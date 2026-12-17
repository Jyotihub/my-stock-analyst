import {decide} from '../src/lib/entryPolicy';
﻿import {expect,test} from 'vitest';
import {entry,investors,type Disclosure,type Report} from '../src/lib/watchlist';
import type {StockPrice} from '../src/types/database';
const row={symbol:'ABC',exchange:'NSE',id:'1',company_name:'ABC',preferred_buy_price:100,strong_buy_price:90} as const;
const now=Date.now();
const price:StockPrice={...row,sector:null,market_cap_category:null,prev_close:null,day_high:null,
  day_low:null,week_52_high:null,week_52_low:null,volume:null,market_cap_cr:null,is_realtime:true,
  fetched_at:new Date(now).toISOString(),isin:'INE1',cmp:100,data_source:'Upstox',provider_at:new Date(now).toISOString()};
const hours=[{exchange:'NSE',start_time:now-600000,end_time:now+600000}];
test('entry levels include boundaries and give strong priority',()=>{
  expect(entry(row,price,hours,now).status).toBe('Preferred entry');
  expect(entry(row,{...price,cmp:90},hours,now).status).toBe('Strong entry');
  expect(entry(row,{...price,cmp:101},hours,now).status).toBe('1.00% above');
  expect(entry(row,price,[],now).status).toBe('Closed');
  expect(entry(row,price,hours,now+300001).status).toBe('Stale');
  expect(entry(row,price,hours,now-1).status).toBe('Unverified');
  expect(entry(row,{...price,exchange:'BSE'},hours,now).status).toBe('Unverified');
});
test('recent research fills empty manual levels',()=>{
  const report={...row,stock_research:null,bull_case:null,bear_case:null,key_risks:[],created_at:new Date(now).toISOString(),attractive_buy_zone_high:110,attractive_buy_zone_low:95,strong_buy_zone_high:95,strong_buy_zone_low:80,verdict:'BUY',entry_policy:{version:2,reasons:[],aiVerdict:'BUY'}} as Report;
  const blank={...row,preferred_buy_price:null,strong_buy_price:null};
  expect(entry(blank,price,hours,now,report).status).toBe('Preferred entry');
  expect(entry(blank,price,hours,now,{...report,created_at:'2001-01-01'}).status).toBe('Set levels');
});
test('investor matches require a source, exclude exits and map BSE by ISIN',()=>{
  const d={investor_id:'123',symbol:'ABC',holding_pct:1,source_url:'https://example.org',investor_profiles:{investor_name:'Test'}} as Disclosure;
  expect(investors(row,{},[{...d,change_status:'EXITED'},d])).toEqual([]);
  expect(investors(row,{},[{...d,source_url:'javascript:unsafe'}])).toEqual([]);
  const bse={...row,exchange:'BSE' as const};
  expect(investors(bse,{},[d])).toEqual([]);
  expect(investors(bse,{'ABC:NSE':price,'ABC:BSE':{...price,exchange:'BSE'}},[d])).toEqual([d]);
});

test('two-sided zones, conflicting verdicts and broken support',()=>{
  const report={verdict:'BUY',entry_policy:{version:2 as const,reasons:[],aiVerdict:'BUY'},
    strong_buy_zone_low:72.96,strong_buy_zone_high:89.79,attractive_buy_zone_low:89.79,attractive_buy_zone_high:101.02};
  expect(decide(33.92,report)).toContain('review');
  expect(decide(72.95,report)).toContain('review');
  expect(decide(72.96,report)).toBe('Strong entry');
  expect(decide(89.79,report)).toBe('Strong entry');
  expect(decide(89.8,report)).toBe('Preferred entry');
  expect(decide(101.03,report)).toBe('Watching');
  expect(decide(90,{...report,verdict:'HOLD'})).toBe('Review required');
  expect(decide(90,{...report,entry_policy:{...report.entry_policy,supportFloor:92}})).toContain('review');
});
