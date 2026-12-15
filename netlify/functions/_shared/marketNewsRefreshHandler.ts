import type { Handler } from '@netlify/functions';
import { createHash } from 'crypto';
import { getErrorStatusCode, verifyAuthorizedUser, supabaseAdmin } from './authGuard';
import { checkRateLimit } from './rateLimiter';
import { requestGeminiChatCompletion } from './geminiChat';
import { searchTavily } from './tavilySearch';

export async function runMarketNewsRefresh(event: Parameters<Handler>[0]): Promise<{
  statusCode: number;
  body: string;
}> {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const user = await verifyAuthorizedUser(event);
    if (!await checkRateLimit(`news:${user.id}`, 10, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded.' }) };
    }

    const openAiKey = process.env.OPENAI_API_KEY;
    const tavilyKey = process.env.TAVILY_API_KEY;
    if (!openAiKey || !tavilyKey) {
      return {
        statusCode: 503,
        body: JSON.stringify({ error: 'API_NOT_CONFIGURED: Configure OPENAI_API_KEY and TAVILY_API_KEY.' }),
      };
    }

    const [{ data: holdings, error: holdingsError }, { data: watchlist, error: watchlistError }] =
      await Promise.all([
        supabaseAdmin.from('portfolio_holdings').select('symbol').eq('user_id', user.id).eq('status', 'ACTIVE'),
        supabaseAdmin.from('watchlists').select('symbol').eq('user_id', user.id),
      ]);
    if (holdingsError) throw holdingsError;
    if (watchlistError) throw watchlistError;

    const symbols = Array.from(
      new Set([...(holdings || []).map((holding) => holding.symbol), ...(watchlist || []).map((item) => item.symbol)])
    ).slice(0, 12);

    const query =
      symbols.length > 0
        ? `India stock market NSE BSE SEBI RBI news ${symbols.join(' ')} latest announcements 2026`
        : 'India stock market NSE BSE SEBI RBI policy corporate earnings news 2026';

    const tavilyResults = await searchTavily(tavilyKey, query, 10);
    const prompt = `Analyze these Indian equity market news items for a retail investor holding: ${symbols.join(', ') || 'General Indian Equities'}.
Raw results: ${JSON.stringify(tavilyResults)}

Return ONLY JSON: { "items": [ { "symbol": "TICKER or null", "category": "Corporate Earnings | Regulatory/SEBI | Macro/RBI | Order Book | General Market", "headline": "string", "summary": "string", "stock_impact_explanation": "string", "sentiment": "Very Positive | Positive | Neutral | Negative | Very Negative", "is_verified_filing": boolean, "reliability_label": "Official Exchange / Verified Media | Unverified Market Speculation", "source_name": "string", "source_url": "string" } ] }`;

    const aiContent = await requestGeminiChatCompletion({
      apiKey: openAiKey,
      jsonMode: true,
      temperature: 0.15,
      messages: [{ role: 'user', content: prompt }],
    });

    const parsed: unknown = JSON.parse(aiContent);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('items' in parsed) ||
      !Array.isArray(parsed.items)
    ) {
      throw new Error('News analysis returned an invalid response.');
    }

    const newsRows = parsed.items.map((item: any) => {
      const hash = createHash('sha256')
        .update(`${item.headline}|${item.source_url}`)
        .digest('hex');
      return {
        user_id: user.id,
        symbol: item.symbol ? String(item.symbol).toUpperCase() : null,
        category: item.category || 'General Market',
        headline: item.headline,
        summary: item.summary,
        stock_impact_explanation: item.stock_impact_explanation,
        sentiment: item.sentiment || 'Neutral',
        is_verified_filing: Boolean(item.is_verified_filing),
        reliability_label: item.reliability_label || 'Verified Source',
        source_name: item.source_name || 'Web Source',
        source_url: item.source_url,
        published_at: new Date().toISOString(),
        content_hash: hash,
      };
    });

    if (newsRows.length > 0) {
      const { error: upsertError } = await supabaseAdmin
        .from('market_news')
        .upsert(newsRows, { onConflict: 'user_id,content_hash' });
      if (upsertError) throw upsertError;
    }

    return { statusCode: 200, body: JSON.stringify({ count: newsRows.length }) };
  } catch (error: unknown) {
    return {
      statusCode: getErrorStatusCode(error),
      body: JSON.stringify({ error: error instanceof Error ? error.message : 'Unexpected server error.' }),
    };
  }
}
