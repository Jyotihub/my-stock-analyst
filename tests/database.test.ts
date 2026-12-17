import { PGlite } from '@electric-sql/pglite';
import { beforeAll, afterAll, expect, test } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

const db = new PGlite();
const owner = '12345678-1234-4123-8123-123456789abc';
beforeAll(async () => {
  await db.exec(`
    create role authenticated;
    create role anon;
    create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key, email text);
    create function auth.uid() returns uuid language sql as $$ select current_setting('test.uid')::uuid $$;
    create function auth.role() returns text language sql as $$ select 'authenticated'::text $$;
    set test.uid='${owner}';
  `);
  for (const file of readdirSync('supabase/migrations').sort()) {
    if (file.startsWith('007')) {
      await db.exec(`
        insert into auth.users values ('${owner}', 'test@example.invalid');
        insert into portfolio_holdings(user_id, company_name, symbol, exchange)
          values ('${owner}', 'Legacy', 'OLD', 'BSE');
        insert into stock_transactions(id,user_id,holding_id,symbol,exchange,transaction_type,
          quantity,price_per_share,transaction_date,created_at)
        select e.id::uuid,h.user_id,h.id,h.symbol,h.exchange,e.kind,e.qty,e.price,'2023-01-01','2023-01-01'
        from portfolio_holdings h cross join (values
          ('00000000-0000-0000-0000-000000000002','SELL',1,20),
          ('00000000-0000-0000-0000-000000000001','BUY',3,10)
        ) e(id,kind,qty,price);
      `);
    }
    const sql = readFileSync('supabase/migrations/' + file, 'utf8')
      .replace(/^CREATE EXTENSION .*$/gm, '').replaceAll('uuid_generate_v4()', 'gen_random_uuid()');
    await db.exec(sql);
  }
  await db.exec(`
    insert into portal_owner(user_id) values ('${owner}');
  `);
});
afterAll(() => db.close());

const record = (type: string, qty: number, price: number, date = '2024-01-02', ratio = '') =>
  db.exec(`select record_transaction('ABC','NSE','${type}','${date}',${qty},${price},0${ratio})`);

test('legacy same-time trades use UUID order before new entries', async () => {
  await db.exec(`set role authenticated;
    select record_transaction('OLD','BSE','SELL','2023-01-01',2,20,1);`);
  expect((await db.query("select status, realized_pnl::int as pnl from portfolio_holdings where symbol='OLD'")).rows)
    .toEqual([{ status: 'CLOSED', pnl: 29 }]);
  await db.exec("delete from portfolio_holdings where symbol='OLD'; reset role");
  expect((await db.query("select * from stock_transactions where symbol='OLD'")).rows).toHaveLength(0);
});

test('unauthorized writes fail, same-day trades serialize and invalid history rolls back', async () => {
  await db.exec('set role authenticated');
  await expect(db.exec('delete from stock_transactions')).rejects.toThrow(/permission denied/);
  await expect(db.exec("select consume_request('test',1,60000)")).rejects.toThrow(/permission denied/);
  await expect(record('SELL', 1, 20)).rejects.toThrow(/exceeds/);
  expect((await db.query("select * from portfolio_holdings where symbol='ABC'")).rows).toHaveLength(0);
  await record('BUY', 2, 10);
  await record('BUY', 2, 20);
  await record('SPLIT', 0, 0, undefined, ',2,1');
  await record('DIVIDEND', 8, 1);
  await record('SELL', 6, 10);
  await expect(record('SELL', 3, 20)).rejects.toThrow(/exceeds/);
  await expect(record('SELL', 1, 20, '2024-01-01')).rejects.toThrow(/exceeds/);
  await expect(record('BUY', -1, 20)).rejects.toThrow(/Invalid/);
  await expect(record('DIVIDEND', 3, 1)).rejects.toThrow(/eligible/);
  await expect(record('SPLIT', 0, 0, undefined, ',2,0')).rejects.toThrow(/split/);
  expect((await db.query("select * from stock_transactions where symbol='ABC'")).rows).toHaveLength(5);
  expect((await db.query("select total_quantity::int as qty, realized_pnl::int as pnl, total_invested::int as basis, dividends_received::int as dividends from portfolio_holdings where symbol='ABC'")).rows)
    .toEqual([{ qty: 2, pnl: 15, basis: 15, dividends: 8 }]);
  await db.exec("set test.uid='12345678-1234-4123-8123-123456789abd'");
  await expect(record('BUY', 1, 1)).rejects.toThrow(/Forbidden/);
  expect((await db.query("select * from portfolio_holdings where symbol='ABC'")).rows).toHaveLength(0);
  await db.exec(`reset role; set test.uid='${owner}'`);
});

test('service-only persistent sliding window isolates buckets and expires', async () => {
  await db.exec('set role service_role');
  expect((await db.query(`select matches_portal_owner('${owner}') as ok`)).rows).toEqual([{ ok: true }]);
  const consume = async (key: string) => (await db.query<{ok: boolean}>(`select consume_request('${key}',1,60000) as ok`)).rows[0].ok;
  expect(await consume('a')).toBe(true);
  expect(await consume('a')).toBe(false);
  expect(await consume('b')).toBe(true);
  await db.exec("reset role; update request_limits set hits=array[now()-interval '2 minutes']; set role service_role");
  expect(await consume('a')).toBe(true);
  await db.exec('reset role');
});

test('finder access is owner-only, append-only and reservations enforce the monthly budget', async () => {
  const hash = 'a'.repeat(64);
  const reserve = async (digest:string, limit:number) =>
    (await db.query<{result:{reserved?:string;busy?:boolean;exhausted?:boolean;cached?:unknown}}>(
      'select reserve_finder_report($1,$2,$3,$4) as result',[owner,'INE000Z01019',digest,limit])).rows[0].result;
  await db.exec(`set role authenticated;
    insert into finder_inputs(isin,kind,period,published,payload)
    values('INE000Z01019','annual','2024-03-31','2024-06-01','{}');`);
  await expect(db.exec('delete from finder_inputs')).rejects.toThrow(/permission denied/);
  await expect(reserve(hash,1)).rejects.toThrow(/permission denied/);
  await db.exec("set test.uid='12345678-1234-4123-8123-123456789abd'");
  expect((await db.query('select * from finder_inputs')).rows).toHaveLength(0);
  await expect(db.exec(`insert into finder_inputs(isin,kind,period,published,payload)
    values('INE000Z01019','annual','2024-03-31','2024-06-02','{}')`)).rejects.toThrow(/row-level security/);
  await db.exec(`reset role; set test.uid='${owner}'; set role service_role`);
  expect(await reserve(hash,0)).toEqual({exhausted:true});
  expect((await reserve(hash,1)).reserved).toBeTruthy();
  expect(await reserve(hash,1)).toEqual({busy:true});
  expect(await reserve('b'.repeat(64),1)).toEqual({exhausted:true});
  await db.exec(`reset role; update finder_reports set report='{"ok":true}'; set role service_role`);
  expect(await reserve(hash,1)).toEqual({cached:{ok:true}});
  await db.exec('reset role');
});

test('batch owner isolation, exclusive lease, recovery and selective retry',async()=>{
  const id='00000000-0000-4000-8000-000000000011';
  const worker='00000000-0000-4000-8000-000000000012';
  const claim=async(retry=false)=>(await db.query<{ok:boolean}>(
    'select claim_finder_batch($1,$2,$3,$4) as ok',[owner,id,worker,retry])).rows[0].ok;
  await db.exec(`insert into finder_batches(id,user_id,name,target,symbols)
    values('${id}','${owner}','Test',10,'[{},{}]'); set role authenticated`);
  expect((await db.query('select * from finder_batches')).rows).toHaveLength(1);
  await expect(claim()).rejects.toThrow(/permission denied/);
  await expect(db.exec("update finder_batches set target=20")).rejects.toThrow(/permission denied/);
  await db.exec("set test.uid='12345678-1234-4123-8123-123456789abd'");
  expect((await db.query('select * from finder_batches')).rows).toHaveLength(0);
  await db.exec(`reset role;set test.uid='${owner}'; set role service_role`);
  expect(await claim()).toBe(true);
  expect(await claim()).toBe(false);
  await db.exec("reset role; update finder_batches set updated_at=now()-interval '4 minutes'; set role service_role");
  expect(await claim()).toBe(true);
  await db.exec(`reset role;update finder_batches set status='completed',results='{"one":{"close":20},"two":{"error":"none"}}';set role service_role`);
  expect(await claim()).toBe(false);
  expect(await claim(true)).toBe(true);
  await db.exec('reset role');
  expect((await db.query('select results,processed from finder_batches')).rows).toEqual([{results:{one:{close:20}},processed:1}]);
});
test('market target union, pinned cache identity and private usage counters', async()=>{
  await db.exec(`insert into watchlists(user_id,symbol,exchange,company_name)
    values ('${owner}','ABC','NSE','ABC');
    insert into stock_prices(symbol,exchange,company_name,data_source,provider_at,cmp,instrument_key)
    values ('ABC','NSE','ABC','Upstox',now(),42,'NSE_EQ|A');
    update stock_prices set cmp=50, provider_at=now()-interval '1 hour' where symbol='ABC';
    update stock_prices set instrument_key='BSE_EQ|A', cmp=80 where symbol='ABC';`);
  expect((await db.query("select cmp::int as price from stock_prices where symbol='ABC'")).rows).toEqual([{price:42}]);
  expect((await db.query(`select jsonb_array_length(market_targets('${owner}')) as n`)).rows).toEqual([{n:1}]);
  await db.exec("set role service_role; select reserve_upstox('quotes'); reset role; set role authenticated");
  await expect(db.exec("select reserve_upstox('quotes')")).rejects.toThrow(/permission denied/);
  await expect(db.exec("select * from market_usage")).rejects.toThrow(/permission denied/);
  await db.exec('reset role');
});
