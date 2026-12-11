import type { Handler } from '@netlify/functions';
import { verifyAuthorizedUser, supabaseAdmin } from './_shared/authGuard';
import { checkRateLimit } from './_shared/rateLimiter';
import { fetchStockFromConfiguredProvider } from './_shared/marketProviders';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const user = await verifyAuthorizedUser(event);

    if (!checkRateLimit(`market-data:${user.id}`, 40, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded. Please wait a minute.' }) };
    }

    const body = JSON.parse(event.body || '{}');
    const items: Array<{ symbol: string; exchange: 'NSE' | 'BSE' }> = body.items || [];

    if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: 'Provide between 1 and 50 valid { symbol, exchange } items.' }),
      };
    }

    const { data: settings } = await supabaseAdmin
      .from('user_settings')
      .select('primary_market_provider')
      .eq('user_id', user.id)
      .single();

    const results = [];
    const errors = [];

    for (const item of items) {
      const cleanSymbol = String(item.symbol || '').trim().toUpperCase();
      const cleanExchange = item.exchange === 'BSE' ? 'BSE' : 'NSE';

      if (!/^[A-Z0-9&-]{1,25}$/.test(cleanSymbol)) {
        errors.push({ symbol: cleanSymbol, error: 'Invalid ticker symbol format' });
        continue;
      }

      try {
        const quote = await fetchStockFromConfiguredProvider(
          cleanSymbol,
          cleanExchange,
          settings?.primary_market_provider
        );

        // Upsert into stock_prices cache
        await supabaseAdmin.from('stock_prices').upsert(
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
            fetched_at: new Date().toISOString(),
          },
          { onConflict: 'symbol,exchange' }
        );

        // Upsert into stock_fundamentals cache
        await supabaseAdmin.from('stock_fundamentals').upsert(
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
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'symbol,exchange' }
        );

        results.push(quote);
      } catch (err: any) {
        errors.push({ symbol: cleanSymbol, exchange: cleanExchange, error: err.message });
      }
    }

    return {
      statusCode: 200,
      body: JSON.stringify({
        refreshed_at: new Date().toISOString(),
        updated: results,
        errors,
      }),
    };
  } catch (err: any) {
    const status = err.message.startsWith('UNAUTHORIZED') ? 401 : err.message.startsWith('FORBIDDEN') ? 403 : 500;
    return {
      statusCode: status,
      body: JSON.stringify({ error: err.message }),
    };
  }
};