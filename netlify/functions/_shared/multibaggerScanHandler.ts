import type { Handler, HandlerEvent, HandlerResponse } from '@netlify/functions';
import { randomUUID } from 'crypto';
import { getErrorStatusCode, verifyAuthorizedUser, supabaseAdmin } from './authGuard';
import { checkRateLimit } from './rateLimiter';
import { requestGeminiChatCompletion } from './geminiChat';
import { fetchStockFromConfiguredProvider } from './marketProviders';
import { searchTavily } from './tavilySearch';

interface DatedSource {
  title: string;
  url: string;
  published_at: string;
  content: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function getRecentSources(results: unknown[], now: Date): DatedSource[] {
  const cutoff = now.getTime() - 30 * 24 * 60 * 60 * 1000;

  return results.flatMap((result): DatedSource[] => {
    if (
      !isRecord(result) ||
      typeof result.title !== 'string' ||
      typeof result.url !== 'string' ||
      typeof result.published_date !== 'string' ||
      typeof result.content !== 'string'
    ) {
      return [];
    }

    const publishedAt = new Date(result.published_date);
    if (
      Number.isNaN(publishedAt.getTime()) ||
      publishedAt.getTime() < cutoff ||
      publishedAt.getTime() > now.getTime()
    ) {
      return [];
    }

    try {
      const url = new URL(result.url);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return [];
    } catch {
      return [];
    }

    return [{
      title: result.title,
      url: result.url,
      published_at: publishedAt.toISOString(),
      content: result.content,
    }];
  });
}

function sourceMentionsCandidate(source: DatedSource, companyName: string, symbol: string): boolean {
  const normalize = (value: string) =>
    value.toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const sourceText = normalize(`${source.title} ${source.url} ${source.content}`);
  const companyText = normalize(companyName)
    .split(' ')
    .filter((word) => !['limited', 'ltd', 'private', 'pvt', 'incorporated', 'inc'].includes(word))
    .join(' ');
  const normalizedSymbol = normalize(symbol);
  return Boolean(
    (companyText && sourceText.includes(companyText)) ||
    (normalizedSymbol && ` ${sourceText} `.includes(` ${normalizedSymbol} `))
  );
}

export async function runMultibaggerScan(event: HandlerEvent): Promise<HandlerResponse> {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const user = await verifyAuthorizedUser(event);
    if (!checkRateLimit(`multibagger:${user.id}`, 5, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded.' }) };
    }

    const openAiKey = process.env.OPENAI_API_KEY;
    const tavilyKey = process.env.TAVILY_API_KEY;
    if (!openAiKey || !tavilyKey) {
      return {
        statusCode: 503,
        body: JSON.stringify({
          error: 'API_NOT_CONFIGURED: Set OPENAI_API_KEY and TAVILY_API_KEY in Netlify to run AI Multibagger Discovery.',
        }),
      };
    }

    const requestBody: unknown = JSON.parse(event.body || '{}');
    const sectorFocus =
      isRecord(requestBody) && typeof requestBody.sector_focus === 'string'
        ? requestBody.sector_focus
        : 'All Structural Growth Sectors';
    const requestedCount =
      isRecord(requestBody) && Number.isFinite(Number(requestBody.count))
        ? Math.trunc(Number(requestBody.count))
        : 10;
    const count = Math.min(10, Math.max(5, requestedCount));
    const scanAsOf = new Date();

    const tavilyResults = await searchTavily(
      tavilyKey,
      `India NSE BSE listed ${sectorFocus} small cap mid cap companies recent earnings order wins growth financial results as of ${scanAsOf.toISOString().slice(0, 10)}`,
      10,
      {
        topic: 'finance',
        timeRange: 'month',
        includePublishedDate: true,
        filterByPublishedDate: true,
      }
    );
    const recentSources = getRecentSources(tavilyResults, scanAsOf);
    if (recentSources.length === 0) {
      return {
        statusCode: 422,
        body: JSON.stringify({ error: 'No dated market sources were found within the past 30 days.' }),
      };
    }

    const prompt = `You are an Indian Institutional Equity Analyst screening NSE/BSE Mid-Cap and Small-Cap companies for long-term (5-10 year) wealth creation.
Current scan time: ${scanAsOf.toISOString()}.
Sector Focus: ${sectorFocus}. Requested count: ${count}.
Use only the dated research sources below. Do not invent current prices, market capitalization, financial metrics, publication dates, or sources. Cite at least one exact URL from this list for each candidate. Exclude candidates without direct supporting evidence.
Web Research Context: ${JSON.stringify(recentSources)}

Scoring Framework (Total 100 points):
- business_quality (max 20)
- growth (max 20)
- financial_health (max 15)
- valuation (max 15)
- industry_growth (max 10)
- governance (max 10)
- technical_strength (max 10)

CRITICAL RULES:
- Exclude companies with severe governance red flags, high promoter pledge, or negative operating cash flow.
- Never promise or guarantee multibagger returns.
- Return ONLY JSON: { "candidates": [ { "rank_position": 1, "symbol": "NSE_TICKER", "exchange": "NSE", "company_name": "string", "industry": "string", "structural_theme": "string", "total_score": number, "score_breakdown": { "business_quality": number, "growth": number, "financial_health": number, "valuation": number, "industry_growth": number, "governance": number, "technical_strength": number }, "fundamental_highlights": ["string"], "growth_drivers": ["string"], "key_risks": ["string"], "valuation_summary": "string", "scenarios": { "bear": "string", "base": "string", "bull": "string" }, "latest_sources": ["exact source URL"] } ] }`;

    const aiContent = await requestGeminiChatCompletion({
      apiKey: openAiKey,
      jsonMode: true,
      temperature: 0.25,
      messages: [{ role: 'user', content: prompt }],
    });

    let parsed: unknown;
    try {
      parsed = JSON.parse(aiContent);
    } catch {
      return {
        statusCode: 502,
        body: JSON.stringify({ error: 'AI provider returned content that was not valid JSON.' }),
      };
    }

    if (!isRecord(parsed) || !Array.isArray(parsed.candidates)) {
      return {
        statusCode: 502,
        body: JSON.stringify({ error: 'AI provider response did not contain a candidates list.' }),
      };
    }

    const { data: marketSettings, error: settingsError } = await supabaseAdmin
      .from('user_settings')
      .select('primary_market_provider, fallback_market_provider')
      .eq('user_id', user.id)
      .maybeSingle();
    if (settingsError) throw settingsError;

    const sourceByUrl = new Map(recentSources.map((source) => [source.url, source]));
    const batchId = randomUUID();

    const candidateResults = await Promise.all(parsed.candidates.slice(0, count).map(async (candidate, idx) => {
      if (!isRecord(candidate)) {
        return { skipped: 'Candidate response was not a valid object.' };
      }

      const symbol = typeof candidate.symbol === 'string' ? candidate.symbol.trim().toUpperCase() : '';
      const candidateLabel = symbol || 'Unknown symbol';
      const exchange = candidate.exchange === 'BSE' ? 'BSE' : 'NSE';
      const score = Number(candidate.total_score);
      const candidateSources = Array.isArray(candidate.latest_sources)
        ? candidate.latest_sources
            .filter((url): url is string => typeof url === 'string')
            .map((url) => sourceByUrl.get(url))
            .filter((source): source is DatedSource => Boolean(source))
        : [];
      const companyName = typeof candidate.company_name === 'string' ? candidate.company_name : '';
      const verifiedSources = candidateSources.filter((source) =>
        sourceMentionsCandidate(source, companyName, symbol)
      );

      if (
        !/^[A-Z0-9&-]{1,25}$/.test(symbol) ||
        !Number.isFinite(score) ||
        score < 0 ||
        score > 100 ||
        verifiedSources.length === 0 ||
        typeof candidate.company_name !== 'string' ||
        typeof candidate.industry !== 'string'
      ) {
        return {
          skipped: `${candidateLabel}: missing valid details or a recent source that names the company/ticker.`,
        };
      }

      try {
        const quote = await fetchStockFromConfiguredProvider(
          symbol,
          exchange,
          marketSettings?.primary_market_provider,
          marketSettings?.fallback_market_provider
        );
        if (
          !quote.market_cap_cr ||
          (quote.market_cap_category !== 'Small Cap' && quote.market_cap_category !== 'Mid Cap')
        ) {
          return {
            skipped: `${symbol}: provider quote did not confirm a small-cap or mid-cap market capitalization.`,
          };
        }

        return {
          row: {
            user_id: user.id,
            scan_batch_id: batchId,
            rank_position: Number(candidate.rank_position) || idx + 1,
            symbol: quote.symbol,
            exchange: quote.exchange,
            company_name: quote.company_name || candidate.company_name,
            industry: candidate.industry,
            structural_theme: typeof candidate.structural_theme === 'string' ? candidate.structural_theme : null,
            market_cap_category: quote.market_cap_category,
            cmp: quote.cmp,
            market_cap_cr: quote.market_cap_cr,
            total_score: score,
            score_breakdown: isRecord(candidate.score_breakdown) ? candidate.score_breakdown : {},
            fundamental_highlights: Array.isArray(candidate.fundamental_highlights) ? candidate.fundamental_highlights : [],
            growth_drivers: Array.isArray(candidate.growth_drivers) ? candidate.growth_drivers : [],
            key_risks: Array.isArray(candidate.key_risks) ? candidate.key_risks : [],
            valuation_summary: typeof candidate.valuation_summary === 'string' ? candidate.valuation_summary : null,
            suggested_entry_low: null,
            suggested_entry_high: null,
            scenarios: isRecord(candidate.scenarios) ? candidate.scenarios : {},
            latest_sources: verifiedSources.map(({ title, url, published_at }) => ({ title, url, published_at })),
            market_data_fetched_at: new Date().toISOString(),
            market_data_source: quote.data_source,
            market_data_is_realtime: quote.is_realtime,
          },
        };
      } catch (error: unknown) {
        const reason = error instanceof Error ? error.message : 'Unknown provider error.';
        return { skipped: `${symbol}: market data lookup failed (${reason})` };
      }
    }));

    const rows = candidateResults.flatMap((result) => result.row ? [result.row] : []);
    const skippedCandidates = candidateResults.flatMap((result) => result.skipped ? [result.skipped] : []);

    if (rows.length === 0) {
      return {
        statusCode: 502,
        body: JSON.stringify({
          error: 'No candidates could be verified against recent sources and current market data.',
          skipped_candidates: skippedCandidates,
        }),
      };
    }

    const { error: insertError } = await supabaseAdmin.from('multibagger_candidates').insert(rows);
    if (insertError) throw insertError;

    return {
      statusCode: 200,
      body: JSON.stringify({
        batch_id: batchId,
        scan_as_of: scanAsOf.toISOString(),
        skipped_candidates: skippedCandidates,
        candidates: rows,
      }),
    };
  } catch (err: unknown) {
    return {
      statusCode: getErrorStatusCode(err),
      body: JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected server error.' }),
    };
  }
}

export const handler: Handler = (event) => runMultibaggerScan(event);