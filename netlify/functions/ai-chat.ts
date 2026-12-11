import type { Handler } from '@netlify/functions';
import { verifyAuthorizedUser, supabaseAdmin } from './_shared/authGuard';
import { checkRateLimit } from './_shared/rateLimiter';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const user = await verifyAuthorizedUser(event);
    if (!checkRateLimit(`chat:${user.id}`, 15, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded.' }) };
    }

    const openAiKey = process.env.OPENAI_API_KEY;
    if (!openAiKey) {
      return {
        statusCode: 503,
        body: JSON.stringify({ error: 'API_NOT_CONFIGURED: Configure OPENAI_API_KEY in Netlify.' }),
      };
    }

    const { message, history = [] } = JSON.parse(event.body || '{}');

    // Load user's live portfolio, settings, watchlist, and latest recommendations
    const [{ data: holdings }, { data: prices }, { data: watchlist }, { data: settings }] = await Promise.all([
      supabaseAdmin.from('portfolio_holdings').select('*').eq('user_id', user.id).eq('status', 'ACTIVE'),
      supabaseAdmin.from('stock_prices').select('*'),
      supabaseAdmin.from('watchlists').select('*').eq('user_id', user.id),
      supabaseAdmin.from('user_settings').select('*').eq('user_id', user.id).single(),
    ]);

    const systemPrompt = `You are "My Investment Analyst", a personal AI Indian Equity Research Assistant.
Investor Profile:
- Beginner Indian retail investor, 5-10+ year horizon, Moderate risk, prefers quality Mid-Cap and Small-Cap businesses, gradual staggered accumulation.
- Available Cash: ₹${settings?.available_cash ?? 0}

User's Active Portfolio Holdings:
${JSON.stringify(holdings || [])}

Cached Market Prices:
${JSON.stringify(prices || [])}

User's Watchlist:
${JSON.stringify(watchlist || [])}

Guidelines:
- Always ground answers in the user's actual portfolio numbers above.
- Explain financial ratios (P/E, ROE, ROCE, Debt/Equity) in clear, beginner-friendly language.
- Never advise buying a stock solely because its price dropped—emphasize business fundamentals and staggered tranches.
- Never execute or claim to execute live orders.`;

    const aiRes = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openAiKey}` },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o',
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          ...history.slice(-8),
          { role: 'user', content: String(message || '') },
        ],
      }),
    });

    const aiData = await aiRes.json();
    const reply = aiData.choices?.[0]?.message?.content || 'Unable to generate response.';

    return { statusCode: 200, body: JSON.stringify({ reply }) };
  } catch (err: any) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};