import type { HandlerEvent, HandlerResponse } from '@netlify/functions';
import { getErrorStatusCode, verifyAuthorizedUser, supabaseAdmin } from './authGuard';
import { checkRateLimit } from './rateLimiter';
import { fetchStockFromConfiguredProvider } from './marketProviders';
import { requestGeminiChatCompletion } from './geminiChat';
import { searchTavily } from './tavilySearch';

export async function runAiResearch(event: HandlerEvent): Promise<HandlerResponse> {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const user = await verifyAuthorizedUser(event);
    return await researchForOwner(user,JSON.parse(event.body || '{}'));
  } catch(error) {
    return {statusCode:getErrorStatusCode(error),body:JSON.stringify({error:'Research unavailable'})};
  }
}

export async function researchForOwner(user:{id:string},input:{symbol:string;exchange?:string;company_name?:string}):Promise<HandlerResponse>{
  try {
    if (!await checkRateLimit(`ai-research:${user.id}`, 10, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded. Wait 60 seconds.' }) };
    }

    const openAiKey = process.env.OPENAI_API_KEY;
    const tavilyKey = process.env.TAVILY_API_KEY;
    if (!openAiKey || !tavilyKey) {
      return {
        statusCode: 503,
        body: JSON.stringify({
          error: 'API_NOT_CONFIGURED: Configure OPENAI_API_KEY and TAVILY_API_KEY in Netlify environment variables.',
        }),
      };
    }

    const { symbol, exchange = 'NSE', company_name } = input;
    const cleanSymbol = String(symbol || '').trim().toUpperCase();
    const cleanExchange = exchange === 'BSE' ? 'BSE' : 'NSE';

    if (!cleanSymbol) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Stock symbol is required.' }) };
    }

    let quote: any = null;
    const { data: marketSettings } = await supabaseAdmin
      .from('user_settings')
      .select('primary_market_provider, fallback_market_provider')
      .eq('user_id', user.id)
      .maybeSingle();
    try {
      quote = await fetchStockFromConfiguredProvider(
        cleanSymbol,
        cleanExchange,
        marketSettings?.primary_market_provider,
        marketSettings?.fallback_market_provider
      );
    } catch {
      const { data: cached } = await supabaseAdmin
        .from('stock_prices')
        .select('*')
        .eq('symbol', cleanSymbol)
        .eq('exchange', cleanExchange)
        .maybeSingle();
      quote = cached;
    }

    const { data: holding } = await supabaseAdmin
      .from('portfolio_holdings')
      .select('average_buy_price, total_quantity')
      .eq('user_id', user.id)
      .eq('symbol', cleanSymbol)
      .eq('exchange', cleanExchange)
      .maybeSingle();

    const searchQuery = `${company_name || cleanSymbol} ${cleanSymbol} NSE BSE share news quarterly results order book promoter holding 2026`;
    const tavilyResults = await searchTavily(tavilyKey, searchQuery, 8);
    const webSources = tavilyResults.map((result: any) => ({
      title: result.title,
      url: result.url,
      published_date: result.published_date || 'Recent',
      snippet: result.content,
    }));

    const prompt = `You are an Indian Equity Research Analyst advising a beginner Indian retail investor with a 5-10 year horizon.
Analyze ${company_name || cleanSymbol} (${cleanExchange}: ${cleanSymbol}).

Verified Market Data:
${JSON.stringify(quote || { note: 'Live quote unavailable; state this explicitly.' })}

User Current Holding:
${JSON.stringify(holding || { note: 'Not currently held in portfolio' })}

Latest Web Search Results (with URLs):
${JSON.stringify(webSources)}

STRICT RULES:
1. Never fabricate numbers or prices. If a metric is missing, state "Data unavailable".
2. Distinguish verified exchange filings/facts from market speculation.
3. Include source URLs in news_analysis.
4. Explain financial terms simply for a beginner.
5. Return ONLY valid JSON matching this exact schema:
{
  "company_name": "string",
  "verdict": "STRONG BUY | BUY | ACCUMULATE | HOLD | REDUCE | SELL",
  "cmp_at_analysis": number,
  "fundamental_rating": number (0-10),
  "technical_rating": number (0-10),
  "valuation_rating": number (0-10),
  "business_quality_rating": number (0-10),
  "risk_rating": number (0-10, where 10 is highest risk),
  "investment_horizon": "string",
  "fair_value_estimate": number,
  "valuation_methodology": "string",
  "attractive_buy_zone_low": number,
  "attractive_buy_zone_high": number,
  "strong_buy_zone_low": number,
  "strong_buy_zone_high": number,
  "accumulation_strategy": "string",
  "beginner_summary": "string",
  "fundamental_analysis": {
    "business_model": "string",
    "growth_and_margins": "string",
    "roe_roce_and_debt": "string",
    "shareholding_and_governance": "string",
    "moat_and_peers": "string"
  },
  "technical_analysis": {
    "moving_averages": "string",
    "rsi_and_macd": "string",
    "support_and_resistance": "string",
    "trend_direction": "string"
  },
  "news_analysis": [
    {
      "headline": "string",
      "date": "string",
      "source_url": "string",
      "is_verified_fact": boolean,
      "impact": "string"
    }
  ],
  "bear_case": { "target_price": number, "thesis": "string" },
  "base_case": { "target_price": number, "thesis": "string" },
  "bull_case": { "target_price": number, "thesis": "string" },
  "key_risks": ["string"],
  "reasoning_points": ["string"]
}`;

    const aiContent = await requestGeminiChatCompletion({
      apiKey: openAiKey,
      jsonMode: true,
      temperature: 0.2,
      messages: [{ role: 'user', content: prompt }],
    });

    const report = JSON.parse(aiContent);

    const { data: savedResearch, error: resErr } = await supabaseAdmin
      .from('stock_research')
      .insert({
        user_id: user.id,
        symbol: cleanSymbol,
        exchange: cleanExchange,
        company_name: report.company_name || company_name || cleanSymbol,
        fundamental_analysis: report.fundamental_analysis,
        technical_analysis: report.technical_analysis,
        news_analysis: report.news_analysis,
        beginner_summary: report.beginner_summary,
        sources: webSources,
        data_freshness_note: quote
          ? `Price synced from ${quote.data_source}`
          : 'Live price unavailable at time of synthesis',
      })
      .select()
      .single();

    if (resErr) throw resErr;

    const { data: savedRec, error: recErr } = await supabaseAdmin
      .from('stock_recommendations')
      .insert({
        user_id: user.id,
        research_id: savedResearch.id,
        symbol: cleanSymbol,
        exchange: cleanExchange,
        verdict: report.verdict,
        cmp_at_analysis: report.cmp_at_analysis || quote?.cmp || 0,
        user_avg_price: holding?.average_buy_price || null,
        fundamental_rating: report.fundamental_rating,
        technical_rating: report.technical_rating,
        valuation_rating: report.valuation_rating,
        business_quality_rating: report.business_quality_rating,
        risk_rating: report.risk_rating,
        investment_horizon: report.investment_horizon,
        fair_value_estimate: report.fair_value_estimate,
        valuation_methodology: report.valuation_methodology,
        attractive_buy_zone_low: report.attractive_buy_zone_low,
        attractive_buy_zone_high: report.attractive_buy_zone_high,
        strong_buy_zone_low: report.strong_buy_zone_low,
        strong_buy_zone_high: report.strong_buy_zone_high,
        accumulation_strategy: report.accumulation_strategy,
        bear_case: report.bear_case,
        base_case: report.base_case,
        bull_case: report.bull_case,
        key_risks: report.key_risks,
        reasoning_points: report.reasoning_points,
      })
      .select()
      .single();

    if (recErr) throw recErr;

    return {
      statusCode: 200,
      body: JSON.stringify({ research: savedResearch, recommendation: savedRec }),
    };
  } catch (error: unknown) {
    return {
      statusCode: getErrorStatusCode(error),
      body: JSON.stringify({ error: error instanceof Error ? error.message : 'Unexpected server error.' }),
    };
  }
}
