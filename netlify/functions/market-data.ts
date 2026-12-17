import { tradingSessions } from './_shared/marketSignals';
import { indiaToday } from '../../src/lib/finder/input';
import { requestData, upstox, asQuote, ticker, type Target } from './_shared/upstoxMarket';
import type { Handler } from '@netlify/functions';
import { getErrorStatusCode, verifyAuthorizedUser, supabaseAdmin } from './_shared/authGuard';
import { checkRateLimit } from './_shared/rateLimiter';
import { fetchStockFromConfiguredProvider } from './_shared/marketProviders';

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const currentIndex = nextIndex++;
      if (currentIndex >= items.length) return;
      results[currentIndex] = await mapper(items[currentIndex]);
    }
  });
  await Promise.all(workers);
  return results;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const user = await verifyAuthorizedUser(event);

    if (!await checkRateLimit(`market-data:${user.id}`, 40, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded. Please wait a minute.' }) };
    }

    let body: unknown;
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, body: JSON.stringify({ error: 'Request body must be valid JSON.' }) };
    }
    if(isRecord(body) && (body.candles==='daily'||body.candles==='intraday')){
      const {symbol,exchange}=body;
      if(typeof symbol!=='string'||!/^[A-Z0-9&-]{1,25}$/.test(symbol)||(exchange!=='NSE'&&exchange!=='BSE'))
        return {statusCode:400,body:'{}'};
      const data=await upstox.candles({symbol,exchange},body.candles==='intraday');
      return {statusCode:200,headers:{'Cache-Control':'private, no-store'},body:JSON.stringify(data)};
    }
    const items = isRecord(body) && Array.isArray(body.items) ? body.items : [];

    if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: 'Provide between 1 and 500 valid { symbol, exchange } items.' }),
      };
    }

    const { data: settings, error: settingsError } = await supabaseAdmin
      .from('user_settings')
      .select('primary_market_provider, fallback_market_provider')
      .eq('user_id', user.id)
      .single();
    if (settingsError) throw settingsError;

    const watchlist=isRecord(body) && body.watchlist===true;
    const primary=watchlist?'upstox':settings?.primary_market_provider;
    const batch=primary==='upstox';
    if(!batch && items.length>50) return {statusCode:400,body:JSON.stringify({error:'Legacy providers support 50 items.'})};
    const targets:Target[]=items.flatMap(item=>{
      if(!isRecord(item) || typeof item.symbol!=='string' || (item.exchange!=='NSE'&&item.exchange!=='BSE')) return [];
      const symbol=item.symbol.trim().toUpperCase();
      return /^[A-Z0-9&-]{1,25}$/.test(symbol)?[{symbol,exchange:item.exchange}]:[];
    });
    if(watchlist){
      const day=indiaToday();
      const [quotes,calendar]=await Promise.all([
        upstox.quotes(targets),
        Promise.all([requestData('/v2/market/timings/'+day,'timings'),requestData('/v2/market/holidays','holidays')])
          .then(([hours,holidays])=>tradingSessions(day,hours,holidays)).catch(()=>null)
      ]);
      return {statusCode:200,headers:{'Cache-Control':'private, no-store'},
        body:JSON.stringify({updated:[...quotes.values()],calendar})};
    }
    const prices=batch?await upstox.quotes(targets).catch(()=>new Map()):new Map();
    let fallbackBudget=16;
    const outcomes = await mapWithConcurrency(items, 8, async (item) => {
      const cleanSymbol = isRecord(item) && typeof item.symbol === 'string'
        ? item.symbol.trim().toUpperCase()
        : '';
      const cleanExchange = isRecord(item) ? item.exchange : null;
      if ((cleanExchange !== 'NSE' && cleanExchange !== 'BSE') || !/^[A-Z0-9&-]{1,25}$/.test(cleanSymbol)) {
        return { error: { symbol: cleanSymbol, exchange: cleanExchange, error: 'Invalid ticker or exchange' } };
      }

      try {
        const price=prices.get(ticker({symbol:cleanSymbol,exchange:cleanExchange}));
        if(price) return {quote:asQuote(price)};
        if(batch && (!settings.fallback_market_provider || fallbackBudget--<=0))
          throw Error('No verified Upstox quote');
        const quote = await fetchStockFromConfiguredProvider(
          cleanSymbol,
          cleanExchange,
          batch?settings.fallback_market_provider:primary,
          batch?null:settings?.fallback_market_provider
        );

        if(quote.data_source==='Upstox') return {quote};
        const fetchedAt = quote.fetched_at;
        const [priceWrite, fundamentalsWrite] = await Promise.all([
          supabaseAdmin.from('stock_prices').upsert(
            {
              symbol: quote.symbol,
              exchange: quote.exchange,
              company_name: quote.company_name,
              sector: quote.sector,
              market_cap_category: quote.market_cap_category,
              cmp: quote.cmp,
              prev_close: quote.prev_close,
              day_high: quote.day_high,
              day_low: quote.day_low,
              week_52_high: quote.week_52_high,
              week_52_low: quote.week_52_low,
              volume: quote.volume,
              market_cap_cr: quote.market_cap_cr,
              data_source: quote.data_source,
              is_realtime: quote.is_realtime,
              provider_at: quote.provider_at,
              fetched_at: fetchedAt,
            },
            { onConflict: 'symbol,exchange' }
          ),
          supabaseAdmin.from('stock_fundamentals').upsert(
            {
              symbol: quote.symbol,
              exchange: quote.exchange,
              pe_ratio: quote.pe_ratio,
              pb_ratio: quote.pb_ratio,
              roe_pct: quote.roe_pct,
              roce_pct: quote.roce_pct,
              eps: quote.eps,
              debt_to_equity: quote.debt_to_equity,
              revenue_growth_3y_pct: quote.revenue_growth_3y_pct,
              profit_growth_3y_pct: quote.profit_growth_3y_pct,
              promoter_holding_pct: quote.promoter_holding_pct,
              promoter_pledge_pct: quote.promoter_pledge_pct,
              data_source: quote.data_source,
              updated_at: fetchedAt,
            },
            { onConflict: 'symbol,exchange' }
          ),
        ]);
        if (priceWrite.error) throw priceWrite.error;
        if (fundamentalsWrite.error) throw fundamentalsWrite.error;

        return { quote };
      } catch (error: unknown) {
        return {
          error: {
            symbol: cleanSymbol,
            exchange: cleanExchange,
            error: error instanceof Error ? error.message : 'Market data request failed.',
          },
        };
      }
    });

    const results = outcomes.flatMap((outcome) => outcome.quote ? [outcome.quote] : []);
    const errors = outcomes.flatMap((outcome) => outcome.error ? [outcome.error] : []);

    return {
      headers:{'Cache-Control':'private, no-store'},
      statusCode: 200,
      body: JSON.stringify({
        refreshed_at: new Date().toISOString(),
        updated: results,
        errors,
      }),
    };
  } catch (err: unknown) {
    return {
      statusCode: getErrorStatusCode(err),
      body: JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected server error.' }),
    };
  }
};