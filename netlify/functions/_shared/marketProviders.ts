import { upstox } from './upstoxMarket';
import { isStale } from '../../../src/lib/quoteTime';

function positive(value: unknown): number | null {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()))) return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function timing(raw: unknown) {
  const now = Date.now();
  const epoch = positive(raw);
  const ms = epoch ? (epoch < 1e12 ? epoch * 1000 : epoch)
    : typeof raw === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(raw) ? Date.parse(raw) : NaN;
  const provider_at = ms > 0 && ms <= now ? new Date(ms).toISOString() : null;
  return { provider_at, fetched_at: new Date(now).toISOString(), is_stale: isStale(provider_at, now) };
}

export interface NormalizedMarketQuote {
  symbol: string;
  exchange: 'NSE' | 'BSE';
  company_name: string;
  sector: string;
  market_cap_category: 'Large Cap' | 'Mid Cap' | 'Small Cap' | 'Micro Cap' | null;
  provider_at: string | null;
  fetched_at: string;
  is_stale: boolean;
  cmp: number;
  prev_close: number | null;
  day_high: number | null;
  day_low: number | null;
  week_52_high: number | null;
  week_52_low: number | null;
  volume: number | null;
  market_cap_cr: number | null;
  pe_ratio: number | null;
  pb_ratio: number | null;
  roe_pct: number | null;
  roce_pct: number | null;
  eps: number | null;
  debt_to_equity: number | null;
  revenue_growth_3y_pct: number | null;
  profit_growth_3y_pct: number | null;
  promoter_holding_pct: number | null;
  promoter_pledge_pct: number | null;
  data_source: string;
  is_realtime: boolean;
}

const PROVIDER_REQUEST_TIMEOUT_MS = 8_000;

async function fetchProviderResponse(
  url: string,
  init: RequestInit,
  providerName: string
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROVIDER_REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error: unknown) {
    if (controller.signal.aborted) {
      throw new Error(`${providerName} request timed out after ${PROVIDER_REQUEST_TIMEOUT_MS / 1000} seconds.`);
    }
    throw new Error(`${providerName} request failed`);
  } finally {
    clearTimeout(timeout);
  }
}

function classifyMarketCap(mcapCr: number | null): 'Large Cap' | 'Mid Cap' | 'Small Cap' | 'Micro Cap' | null {
  if (!mcapCr || mcapCr <= 0) return null;
  if (mcapCr >= 50000) return 'Large Cap';
  if (mcapCr >= 15000) return 'Mid Cap';
  if (mcapCr >= 1000) return 'Small Cap';
  return 'Micro Cap';
}

// Adapter 1: EODHD (Supports NSE & BSE via .NSE / .BSE suffixes)
async function fetchFromEODHD(symbol: string, exchange: 'NSE' | 'BSE'): Promise<NormalizedMarketQuote> {
  const apiKey = process.env.EODHD_API_KEY;
  if (!apiKey) {
    throw new Error('PROVIDER_NOT_CONFIGURED: EODHD_API_KEY is missing in environment variables.');
  }

  const suffix = exchange === 'NSE' ? 'NSE' : 'BSE';
  const ticker = `${symbol.toUpperCase()}.${suffix}`;

  const [quoteRes, fundRes] = await Promise.all([
    fetchProviderResponse(
      `https://eodhd.com/api/real-time/${encodeURIComponent(ticker)}?api_token=${apiKey}&fmt=json`,
      {},
      'EODHD quote'
    ),
    fetchProviderResponse(
      `https://eodhd.com/api/fundamentals/${encodeURIComponent(ticker)}?api_token=${apiKey}&fmt=json`,
      {},
      'EODHD fundamentals'
    ),
  ]);

  if (!quoteRes.ok) {
    throw new Error(`EODHD quote error (${quoteRes.status}) for ${ticker}`);
  }

  const q = await quoteRes.json();
  const f = fundRes.ok ? await fundRes.json() : null;

  const cmp = positive(q.close);
  if (!cmp || cmp < 0.01 || cmp >= 1e12 || (q.code && q.code !== ticker && q.code !== symbol.toUpperCase())) {
    throw new Error(`No valid market price returned for ${ticker}`);
  }

  const cap = positive(f?.Highlights?.MarketCapitalization);
  const rawMcap = cap ? positive(Number((cap / 1e7).toFixed(2))) : null;

  return {
    symbol: symbol.toUpperCase(),
    exchange,
    company_name: f?.General?.Name || symbol.toUpperCase(),
    sector: f?.General?.Sector || 'Unclassified',
    market_cap_category: classifyMarketCap(rawMcap),
    cmp,
    prev_close: positive(q.previousClose),
    day_high: positive(q.high),
    day_low: positive(q.low),
    week_52_high: positive(f?.Technicals?.['52WeekHigh']),
    week_52_low: positive(f?.Technicals?.['52WeekLow']),
    volume: q.volume ? Number(q.volume) : null,
    market_cap_cr: rawMcap ? Number(rawMcap.toFixed(2)) : null,
    pe_ratio: f?.Highlights?.PERatio ? Number(f.Highlights.PERatio) : null,
    pb_ratio: f?.Valuation?.PriceBookMRQ ? Number(f.Valuation.PriceBookMRQ) : null,
    roe_pct: f?.Highlights?.ReturnOnEquityTTM ? Number((Number(f.Highlights.ReturnOnEquityTTM) * 100).toFixed(2)) : null,
    roce_pct: null,
    eps: f?.Highlights?.EarningsShare ? Number(f.Highlights.EarningsShare) : null,
    debt_to_equity: null,
    revenue_growth_3y_pct: null,
    profit_growth_3y_pct: null,
    promoter_holding_pct: f?.SharesStats?.PercentInsiders ? Number(f.SharesStats.PercentInsiders) : null,
    promoter_pledge_pct: null,
    ...timing(q.timestamp),
    data_source: 'EODHD (15-min Delayed / EOD)',
    is_realtime: false,
  };
}

// Adapter 2: IndianAPI (Native NSE/BSE REST API)
async function fetchFromIndianAPI(symbol: string, exchange: 'NSE' | 'BSE'): Promise<NormalizedMarketQuote> {
  const apiKey = process.env.INDIANAPI_KEY;
  if (!apiKey) {
    throw new Error('PROVIDER_NOT_CONFIGURED: INDIANAPI_KEY is missing in environment variables.');
  }

  const res = await fetchProviderResponse(
    `https://stock.indianapi.in/stock?name=${encodeURIComponent(symbol)}`,
    { headers: { 'X-Api-Key': apiKey } },
    'IndianAPI'
  );

  if (!res.ok) {
    throw new Error(`IndianAPI error (${res.status}) for ${symbol}`);
  }

  const data = await res.json();
  const cmp = positive(data?.currentPrice?.[exchange]);

  if (!cmp || cmp < 0.01 || cmp >= 1e12) {
    throw new Error(`No valid price returned from IndianAPI for ${symbol}`);
  }

  const cap = positive(data?.keyMetrics?.marketCap);
  const mcapCr = cap ? positive(Number(cap.toFixed(2))) : null;

  return {
    symbol: symbol.toUpperCase(),
    exchange,
    company_name: data?.companyName || symbol.toUpperCase(),
    sector: data?.industry || 'Unclassified',
    market_cap_category: classifyMarketCap(mcapCr),
    cmp,
    prev_close: positive(data?.previousClose),
    day_high: positive(data?.dayHigh),
    day_low: positive(data?.dayLow),
    week_52_high: positive(data?.yearHigh),
    week_52_low: positive(data?.yearLow),
    volume: data?.volume ? Number(data.volume) : null,
    market_cap_cr: mcapCr,
    pe_ratio: data?.keyMetrics?.peRatio ? Number(data.keyMetrics.peRatio) : null,
    pb_ratio: data?.keyMetrics?.pbRatio ? Number(data.keyMetrics.pbRatio) : null,
    roe_pct: data?.keyMetrics?.roe ? Number(data.keyMetrics.roe) : null,
    roce_pct: data?.keyMetrics?.roce ? Number(data.keyMetrics.roce) : null,
    eps: data?.keyMetrics?.eps ? Number(data.keyMetrics.eps) : null,
    debt_to_equity: data?.keyMetrics?.debtToEquity ? Number(data.keyMetrics.debtToEquity) : null,
    revenue_growth_3y_pct: null,
    profit_growth_3y_pct: null,
    promoter_holding_pct: null,
    promoter_pledge_pct: null,
    ...timing(data?.timestamp ?? data?.lastUpdated),
    data_source: 'IndianAPI (Delayed NSE/BSE Feed)',
    is_realtime: false,
  };
}

export async function fetchStockFromConfiguredProvider(
  symbol: string,
  exchange: 'NSE' | 'BSE',
  preferredProvider?: string,
  fallbackProvider?: string | null
): Promise<NormalizedMarketQuote> {
  if (exchange !== 'NSE' && exchange !== 'BSE') throw new Error('Invalid exchange');
  const provider = (preferredProvider || process.env.MARKET_DATA_PROVIDER || 'upstox').toLowerCase();
  const fallback = fallbackProvider?.toLowerCase();

  const fetchFromProvider = (providerName: string) => {
    if (providerName === 'upstox') return upstox.quote({symbol,exchange});
    if (providerName === 'indianapi') return fetchFromIndianAPI(symbol, exchange);
    if (providerName === 'eodhd') return fetchFromEODHD(symbol, exchange);
    throw new Error(`Unsupported market data provider: ${providerName}`);
  };

  try {
    return await fetchFromProvider(provider);
  } catch (primaryError) {
    if (!fallback || fallback === provider) throw primaryError;

    try {
      return await fetchFromProvider(fallback);
    } catch (fallbackError) {
      const primaryMessage = primaryError instanceof Error ? primaryError.message : 'Unknown provider error';
      const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : 'Unknown provider error';
      throw new Error(`Primary provider failed: ${primaryMessage}. Fallback provider failed: ${fallbackMessage}`);
    }
  }
}