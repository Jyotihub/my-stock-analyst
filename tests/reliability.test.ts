import { afterEach, expect, test, vi } from 'vitest';
import { verifyAuthorizedUser } from '../netlify/functions/_shared/authGuard';
import { checkRateLimit } from '../netlify/functions/_shared/rateLimiter';
import { fetchStockFromConfiguredProvider as quote } from '../netlify/functions/_shared/marketProviders';
import { recalculateHoldingFromTransactions as replay } from '../src/lib/portfolioMath';
import type { StockTransaction } from '../src/types/database';

const { getUser, rpc } = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { getUser }, rpc }) }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const event = { headers: { authorization: 'Bearer fixture' } };
const owner = '12345678-1234-4123-8123-123456789abc';
test.each([undefined, '', 'invalid'])('fails closed with owner %s', async value => {
  vi.stubEnv('AUTHORIZED_OWNER_UUID', value);
  await expect(verifyAuthorizedUser(event)).rejects.toThrow(/configuration/);
  expect(getUser).not.toHaveBeenCalled();
});

test('requires a valid session, matching owner and database configuration', async () => {
  vi.stubEnv('AUTHORIZED_OWNER_UUID', owner);
  await expect(verifyAuthorizedUser({ headers: {} })).rejects.toThrow(/UNAUTHORIZED/);
  getUser.mockResolvedValueOnce({ error: true }).mockResolvedValueOnce({ data: { user: { id: 'other' } } })
    .mockResolvedValue({ data: { user: { id: owner } } });
  await expect(verifyAuthorizedUser(event)).rejects.toThrow(/UNAUTHORIZED/);
  await expect(verifyAuthorizedUser(event)).rejects.toThrow(/FORBIDDEN/);
  rpc.mockResolvedValueOnce({ data: false }).mockResolvedValueOnce({ data: true });
  await expect(verifyAuthorizedUser(event)).rejects.toThrow(/configuration/);
  expect(await verifyAuthorizedUser(event)).toEqual({ id: owner });
});

test('limiter denies exhausted keys and fails closed on errors', async () => {
  rpc.mockResolvedValueOnce({ data: false }).mockResolvedValueOnce({ error: true });
  expect(await checkRateLimit('a')).toBe(false);
  expect(rpc).toHaveBeenCalledWith('consume_request', { p_bucket: 'a', p_max: 30, p_window_ms: 60000 });
  await expect(checkRateLimit('a')).rejects.toThrow(/unavailable/);
});

test.each([undefined, 0, -2, 'Infinity', true, 'bad'])('rejects invalid BSE price %s despite NSE data', async BSE => {
  vi.stubEnv('INDIANAPI_KEY', 'fixture');
  vi.stubGlobal('fetch', async () => Response.json({ currentPrice: { NSE: 50, BSE } }));
  await expect(quote('ABC', 'BSE', 'indianapi')).rejects.toThrow(/valid price/);
});

test('fallback keeps exchange, unknown cap and provider age', async () => {
  vi.stubEnv('INDIANAPI_KEY', 'fixture');
  vi.stubEnv('EODHD_API_KEY', 'fixture');
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ currentPrice: { NSE: 50 } }))
    .mockResolvedValueOnce(Response.json({ close: 40, timestamp: 1700000000 }))
    .mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal('fetch', fetch);
  expect(await quote('ABC', 'BSE', 'indianapi', 'eodhd')).toMatchObject({
    exchange: 'BSE', cmp: 40, market_cap_category: null, market_cap_cr: null,
    provider_at: '2023-11-14T22:13:20.000Z', is_stale: true, fetched_at: expect.any(String),
  });
  expect(fetch.mock.calls[1][0]).toContain('ABC.BSE');
});

function tx(order: number, kind: StockTransaction['transaction_type'], quantity: number, price: number, fee = 0) {
  return { ledger_order: order, transaction_type: kind, transaction_date: '2024-01-01',
    quantity, price_per_share: price, brokerage_charges: fee } as StockTransaction;
}
test('fees, same-day ordering, splits, dividends and closing out', () => {
  const ledger = [tx(5,'SELL',3,12,1), tx(1,'BUY',2,10,2), tx(2,'BUY',2,19),
    { ...tx(3,'SPLIT',0,0), split_ratio_numerator: 2, split_ratio_denominator: 1 }, tx(4,'DIVIDEND',8,1)];
  expect(replay(ledger)).toEqual({ totalQuantity: 5, totalInvested: 37.5, averageBuyPrice: 7.5,
    totalBrokerage: 3, realizedPnl: 12.5, dividendsReceived: 8 });
  expect(replay([...ledger, tx(6,'SELL',5,10)])).toMatchObject({ totalInvested: 0, realizedPnl: 25 });
});
test.each([tx(1,'SELL',1,1), tx(1,'BUY',0,1), tx(1,'BUY',1,Infinity), tx(1,'DIVIDEND',1,1),
  tx(1,'SPLIT',0,0), tx(1,'BUY',1,1,-1)])('rejects invalid ledger %#', entry => {
  expect(() => replay([entry])).toThrow();
});

test('fresh and undated quotes retain distinct retrieval metadata', async () => {
  vi.stubEnv('INDIANAPI_KEY', 'fixture');
  const timestamp = new Date(Date.now() - 60000).toISOString();
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ currentPrice: { NSE: '100' }, timestamp, keyMetrics: { marketCap: 20000 } }))
    .mockResolvedValueOnce(Response.json({ currentPrice: { NSE: '100' } })));
  expect(await quote('ABC','NSE','indianapi')).toMatchObject({
    provider_at: timestamp, is_stale: false, market_cap_category: 'Mid Cap',
  });
  expect(await quote('ABC','NSE','indianapi')).toMatchObject({ provider_at: null, is_stale: true });
});

test('a backdated sale cannot invalidate a later sale', () => {
  const early = { ...tx(3,'SELL',2,15), transaction_date: '2024-01-02' };
  const late = { ...tx(2,'SELL',4,15), transaction_date: '2024-01-03' };
  expect(() => replay([tx(1,'BUY',5,10), late, early])).toThrow(/exceeds/);
});
