import type { Handler, HandlerEvent, HandlerResponse } from '@netlify/functions';
import { getErrorStatusCode, verifyAuthorizedUser, supabaseAdmin } from './_shared/authGuard';
import { requestGeminiChatCompletion } from './_shared/geminiChat';
import { checkRateLimit } from './_shared/rateLimiter';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  // Leave time for the local 30-second runtime to serialize and return the response.
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<HandlerResponse>(resolve => {
    timer = setTimeout(() => {
      resolve({ statusCode: 504, body: JSON.stringify({ error: 'The analyst took too long. Retry or ask a shorter question.' }) });
      controller.abort();
    }, 25_000);
  });
  try {
    return await Promise.race([answer(event, controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
};

async function answer(event: HandlerEvent, signal: AbortSignal): Promise<HandlerResponse> {
  let stage = 'authentication';
  try {
    const user = await verifyAuthorizedUser(event);
    signal.throwIfAborted();
    if (!await checkRateLimit(`chat:${user.id}`, 15, 60_000)) {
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

    if (typeof message !== 'string' || !message.trim() || message.length > 4000 || !Array.isArray(history)) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Enter a question of up to 4,000 characters.' }) };
    }
    const previous = history.slice(-8)
      .filter(m => (m?.role === 'assistant' || m?.role === 'user') && typeof m.content === 'string')
      .map(m => ({ role: m.role, content: m.content.slice(0, 2000) }));
    if (previous.at(-1)?.role === 'user' && previous.at(-1)?.content === message) previous.pop();
    signal.throwIfAborted();
    stage = 'portfolio';
    const context = await Promise.all([
      supabaseAdmin.from('portfolio_holdings')
        .select('symbol,exchange,company_name,sector,market_cap_category,total_quantity,average_buy_price,total_invested,target_price')
        .eq('user_id', user.id).eq('status', 'ACTIVE').abortSignal(signal),
      supabaseAdmin.from('watchlists').select('symbol,exchange,preferred_buy_price,strong_buy_price')
        .eq('user_id', user.id).abortSignal(signal),
      supabaseAdmin.from('user_settings').select('available_cash').eq('user_id', user.id).abortSignal(signal).single(),
    ]);
    if (context.some(result => result.error)) throw Error('UPSTREAM: Unable to load portfolio details.');
    const [{ data: holdings }, { data: watchlist }, { data: settings }] = context;
    const tracked = [...(holdings || []), ...(watchlist || [])];
    const symbols = [...new Set(tracked.map(row => row.symbol))];
    const listings = new Set(tracked.map(row => row.exchange + ':' + row.symbol));
    stage = 'prices';
    const cached = symbols.length ? await supabaseAdmin.from('stock_prices')
      .select('symbol,exchange,cmp,prev_close,market_cap_cr,provider_at,data_source')
      .in('symbol', symbols).abortSignal(signal) : { data: [], error: null };
    if (cached.error) throw Error('UPSTREAM: Unable to load cached prices.');
    const prices = cached.data?.filter(row => listings.has(row.exchange + ':' + row.symbol));
    signal.throwIfAborted();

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
- Answer concisely in under 300 words. Label missing or stale market data and never invent prices.
- Always ground answers in the user's actual portfolio numbers above.
- Explain financial ratios (P/E, ROE, ROCE, Debt/Equity) in clear, beginner-friendly language.
- Never advise buying a stock solely because its price dropped—emphasize business fundamentals and staggered tranches.
- Never execute or claim to execute live orders.`;

    stage = 'gemini';
    const reply = await requestGeminiChatCompletion({
      apiKey: openAiKey,
      model: process.env.GEMINI_CHAT_MODEL?.trim() || process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
      temperature: 0.3,
      singleAttempt: true,
      signal,
      messages: [
        { role: 'system', content: systemPrompt },
        ...previous,
        { role: 'user', content: String(message || '') },
      ],
    });

    return { statusCode: 200, body: JSON.stringify({ reply }) };
  } catch (err: unknown) {
    const status = getErrorStatusCode(err);
    if (status === 401 || status === 403)
      return { statusCode: status, body: JSON.stringify({ error: 'Sign in with the owner account again.' }) };
    const detail = err instanceof Error ? err.message : '';
    const upstream = Number(/Gemini .*\(HTTP (\d{3})\)/.exec(detail)?.[1]);
    let code = status;
    let message = 'Unable to load chat context. Please retry.';
    if (stage === 'gemini') {
      code = 502;
      message = 'Gemini could not return an answer. Please retry.';
      if (upstream === 429) {
        code = 429;
        message = 'Gemini rate limit or quota reached. Wait before retrying and check your Gemini quota.';
      } else if (upstream === 401 || upstream === 403) {
        code = 503;
        message = 'Gemini denied access. Check the server API key and model permissions.';
      } else if (upstream === 404) {
        code = 503;
        message = 'Gemini chat model unavailable. Check GEMINI_CHAT_MODEL.';
      } else if (upstream >= 500) {
        code = 503;
        message = 'Gemini is temporarily unavailable. Please retry shortly.';
      } else if (detail.includes('response budget') || detail.includes('filtered this response')) {
        message = 'Gemini could not complete this response. Try a shorter or rephrased question.';
      }
    } else if (stage === 'portfolio' || stage === 'prices') {
      message = 'Unable to load ' + stage + ' from Supabase. Check the connection and schema.';
    }
    // Never log prompt, response body, API keys or owner identifiers.
    if (!signal.aborted) console.warn('ai-chat failure', { stage, status: code, upstream: upstream || undefined });
    return { statusCode: code, body: JSON.stringify({ error: message }) };
  }
}
