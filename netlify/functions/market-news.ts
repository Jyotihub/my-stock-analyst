import type { Handler } from '@netlify/functions';
import { createHash } from 'crypto';
import { verifyAuthorizedUser, supabaseAdmin } from './_shared/authGuard';
import { checkRateLimit } from './_shared/rateLimiter';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const user = await verifyAuthorizedUser(event);
    if (!checkRateLimit(`news:${user.id}`, 10, 60_000)) {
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

    const [{ data: holdings }, { data: watchlist }] = await Promise.all([
      supabaseAdmin.from('portfolio_holdings').select('symbol').eq('user_id', user.id).eq('status', 'ACTIVE'),
      supabaseAdmin.from('watchlists').select('symbol').eq('user_id', user.id),
    ]);

    const symbols = Array.from(
      new Set([...(holdings || []).map((h) => h.symbol), ...(watchlist || []).map((w) => w.symbol)])
    ).slice(0, 12);

    const query =
      symbols.length > 0
        ? `India stock market NSE BSE SEBI RBI news ${symbols.join(' ')} latest announcements 2026`
        : 'India stock market NSE BSE SEBI RBI policy corporate earnings news 2026';

    const tavilyRes = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: tavilyKey, query, search_depth: 'advanced', max_results: 10 }),
    });
    const tavilyData = tavilyRes.ok ? await tavilyRes.json() : { results: [] };

    const prompt = `Analyze these Indian equity market news items for a retail investor holding: ${symbols.join(', ') || 'General Indian Equities'}.
Raw results: ${JSON.stringify(tavilyData.results || [])}

Return ONLY JSON: { "items": [ { "symbol": "TICKER or null", "category": "Corporate Earnings | Regulatory/SEBI | Macro/RBI | Order Book | General Market", "headline": "string", "summary": "string", "stock_impact_explanation": "string", "sentiment": "Very Positive | Positive | Neutral | Negative | Very Negative", "is_verified_filing": boolean, "reliability_label": "Official Exchange / Verified Media | Unverified Market Speculation", "source_name": "string", "source_url": "string" } ] }`;

    const aiRes = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openAiKey}` },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        temperature: 0.15,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    const aiData = await aiRes.json();
    const parsed = JSON.parse(aiData.choices[0].message.content);

    const newsRows = (parsed.items || []).map((item: any) => {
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
      await supabaseAdmin.from('market_news').upsert(newsRows, { onConflict: 'user_id,content_hash' });
    }

    return { statusCode: 200, body: JSON.stringify({ count: newsRows.length }) };
  } catch (err: any) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};