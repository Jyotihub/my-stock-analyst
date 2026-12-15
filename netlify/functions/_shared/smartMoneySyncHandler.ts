import type { Handler } from '@netlify/functions';
import { getErrorStatusCode, verifyAuthorizedUser, supabaseAdmin } from './authGuard';
import { checkRateLimit } from './rateLimiter';
import { requestGeminiChatCompletion } from './geminiChat';
import { searchTavily } from './tavilySearch';

export async function runSmartMoneySync(event: Parameters<Handler>[0]): Promise<{
  statusCode: number;
  body: string;
}> {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const user = await verifyAuthorizedUser(event);
    if (!await checkRateLimit(`smart-money:${user.id}`, 8, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded.' }) };
    }

    const openAiKey = process.env.OPENAI_API_KEY;
    const tavilyKey = process.env.TAVILY_API_KEY;
    if (!openAiKey || !tavilyKey) {
      return {
        statusCode: 503,
        body: JSON.stringify({
          error: 'API_NOT_CONFIGURED: Configure OPENAI_API_KEY and TAVILY_API_KEY to fetch public quarterly disclosures.',
        }),
      };
    }

    const { investor_id, investor_name } = JSON.parse(event.body || '{}');
    if (!investor_id || !investor_name) {
      return { statusCode: 400, body: JSON.stringify({ error: 'investor_id and investor_name required.' }) };
    }

    const searchResults = await searchTavily(
      tavilyKey,
      `"${investor_name}" latest portfolio shareholding pattern NSE BSE quarterly filing 2026`,
      8
    );

    const prompt = `Extract publicly disclosed quarterly shareholding (>1% stake) for prominent Indian investor "${investor_name}" from these search results:
${JSON.stringify(searchResults)}

RULES:
- Only include holdings supported by official quarterly shareholding disclosures in the sources.
- Never fabricate percentages or infer live trades.
- Return ONLY JSON: { "quarter_label": "e.g. Q2 FY27", "holdings": [ { "symbol": "NSE_TICKER", "company_name": "string", "holding_pct": number, "prev_quarter_pct": number | null, "change_status": "NEW_ENTRY | INCREASED | UNCHANGED | REDUCED | EXITED", "source_url": "string" } ] }`;

    const aiContent = await requestGeminiChatCompletion({
      apiKey: openAiKey,
      jsonMode: true,
      temperature: 0.1,
      messages: [{ role: 'user', content: prompt }],
    });

    const parsed = JSON.parse(aiContent);
    const quarter = parsed.quarter_label || 'Latest Disclosed Quarter';

    const rows = (parsed.holdings || []).map((h: any) => ({
      user_id: user.id,
      investor_id,
      symbol: String(h.symbol).toUpperCase(),
      company_name: h.company_name,
      quarter_label: quarter,
      holding_pct: Number(h.holding_pct) || 0,
      prev_quarter_pct: h.prev_quarter_pct !== null ? Number(h.prev_quarter_pct) : null,
      change_status: h.change_status || 'UNCHANGED',
      source_url: h.source_url || '',
      disclosed_at: new Date().toISOString().slice(0, 10),
    }));

    if (rows.length > 0) {
      const { error: upsertError } = await supabaseAdmin
        .from('investor_portfolios')
        .upsert(rows, { onConflict: 'investor_id,symbol,quarter_label' });
      if (upsertError) throw upsertError;
    }

    return { statusCode: 200, body: JSON.stringify({ quarter_label: quarter, holdings: rows }) };
  } catch (err: unknown) {
    return {
      statusCode: getErrorStatusCode(err),
      body: JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected server error.' }),
    };
  }
}

export const handler: Handler = (event) => runSmartMoneySync(event);