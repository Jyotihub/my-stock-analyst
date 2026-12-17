import {expect,test,vi,afterEach} from 'vitest';
import {signal,openSession,tradingSessions} from '../netlify/functions/_shared/marketSignals';
import {normalize,upstox,TokenError} from '../netlify/functions/_shared/upstoxMarket';
import {master} from '../netlify/functions/_shared/upstox';
import {monitor} from '../netlify/functions/market-monitor-background';

const db=vi.hoisted(()=>({rpc:vi.fn(),from:vi.fn()}));
vi.mock('../netlify/functions/_shared/authGuard',()=>({supabaseAdmin:db}));
vi.mock('../netlify/functions/_shared/upstox',async importOriginal=>({
  ...await importOriginal<object>(),master:vi.fn()
}));
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();vi.clearAllMocks()});
const row={exchange:'BSE',symbol:'TEST',isin:'INE000Z01019',strategy:'',name:'Company'} as const;
const w={...row,preferred:100,strong:80,dynamic:110,deep:90,enabled:true};
const now=Date.now();
const raw={instrument_token:'BSE_EQ|'+row.isin,symbol:'TEST',last_price:95,last_trade_time:String(now),ohlc:{close:100}};
const session={exchange:'BSE',start_time:now-600000,end_time:now+600000};
const q=normalize(row,raw,now)!;
test('strict listing and session checks including a special session',()=>{
  expect(openSession(session,'BSE',session.end_time)).toBe(false);
  expect(signal(w,q,[],now)).toBeUndefined();
  expect(signal(w,q,[{...session,exchange:'NSE'}],now)).toBeUndefined();
  expect(signal(w,q,[session],now+300001)).toBeUndefined();
  expect(signal(w,q,[session],now)).toEqual({zone:'manual preferred',significant:true});
  expect(signal(w,{...q,cmp:105},[session],now)).toBeUndefined();
  for(const bad of [{last_price:0},{last_price:NaN},{symbol:'OTHER'},{instrument_token:'NSE_EQ|'+row.isin},
    {last_trade_time:now+1},{last_trade_time:null}]){
    expect(normalize(row,{...raw,...bad},now)).toBeUndefined();
  }
});
function setup(){
  vi.stubEnv('UPSTOX_ANALYTICS_TOKEN','test-only');
  vi.stubEnv('UPSTOX_TOKEN_EXPIRES_AT',new Date(now+90*86400000).toISOString());
  vi.stubEnv('TELEGRAM_BOT_TOKEN','');
  vi.mocked(master).mockResolvedValue([row]);
  db.rpc.mockImplementation(async name=>({data:name==='market_targets'?[w]:true}));
  const events=new Set();
  const insert=vi.fn(async item=>{
    if(events.has(item.market_event))return {error:{code:'23505'}};
    events.add(item.market_event);
    return {};
  });
  const update=vi.fn(()=>({eq:()=>({or:()=>({select:()=>({maybeSingle:async()=>({data:true})})})})}));
  db.from.mockImplementation(()=>({insert,update,delete:()=>({lt:vi.fn()}),upsert:(prices:unknown)=>({select:async()=>({data:prices})})}));
  const fetch=vi.fn(async (url:string)=>Response.json({status:'success',
    data:url.includes('holidays')?[]:url.includes('timings')?[session]:{'BSE_EQ:TEST':raw}}));
  vi.stubGlobal('fetch',fetch);
  return {insert,fetch,update};
}
test('501 unique targets split at 500, retain verified partial results',async()=>{
  const {fetch}=setup();
  const many=[row,...Array.from({length:500},(_,i)=>({...row,symbol:'X'+i,isin:'INE'+String(i).padStart(9,'0')}))];
  vi.mocked(master).mockResolvedValue(many);
  expect((await upstox.quotes([...many,row])).size).toBe(1);
  expect(fetch.mock.calls.map(([url])=>url.split(',').length)).toEqual([500,1]);
  expect(fetch.mock.calls[0][0]).not.toContain('test-only');
});
test('rejected credentials stop without retries or raw errors',async()=>{
  const {fetch}=setup();
  fetch.mockResolvedValue(new Response('sensitive',{status:401}));
  await expect(upstox.quotes([row])).rejects.toThrow(TokenError);
  expect(fetch).toHaveBeenCalledTimes(1);
});
test('two scheduled passes persist one alert and run one significant reassessment',async()=>{
  const {insert,update}=setup();
  vi.stubEnv('MARKET_AI_ENABLED','true');
  const research=vi.spyOn(await import('../netlify/functions/_shared/aiResearchHandler'),'researchForOwner')
    .mockResolvedValue({statusCode:200,body:''});
  await monitor('owner');
  await monitor('owner');
  expect(insert).toHaveBeenCalledTimes(2);
  expect(research).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith(expect.objectContaining({health:'ok',received:1}));
});

test('holiday closure wins and special opening replaces regular hours',()=>{
  const special={...session,start_time:now+12345};
  const holiday={date:'today',closed_exchanges:['NSE'],open_exchanges:[special]};
  expect(tradingSessions('today',[session,{...session,exchange:'NSE'}],[holiday])).toEqual([special]);
});

test('daily and intraday requests use exchange-specific v3 candles',async()=>{
  const {fetch}=setup();
  const candles=Array.from({length:201},(_,i)=>[new Date(now-i*86400000).toISOString(),1,1,1,200-i]);
  fetch.mockImplementation(async()=>Response.json({status:'success',data:{candles}}));
  expect(await upstox.candles(row,false)).toMatchObject({sma:100.5,sessions:200});
  await upstox.candles(row,true);
  expect(fetch.mock.calls[0][0]).toContain('/v3/historical-candle/BSE_EQ%7C'+row.isin+'/days/1/');
  expect(fetch.mock.calls[1][0]).toContain('/intraday/BSE_EQ%7C'+row.isin+'/minutes/5');
});
test('invalid dispatch credentials cannot reach the owner data',async()=>{
  const {handler}=await import('../netlify/functions/market-monitor-background');
  vi.stubEnv('MARKET_MONITOR_SECRET','a'.repeat(32));
  expect(await handler({httpMethod:'POST',headers:{}} as any,{} as any,()=>{})).toMatchObject({statusCode:403});
  expect(db.rpc).not.toHaveBeenCalled();
});

test('Suzlon discrepancy generates a review instead of a price target even under manual thresholds',async()=>{
  const report={fair_value_estimate:112.24,verdict:'HOLD',strong_buy_zone_low:72.96,strong_buy_zone_high:89.79,
    attractive_buy_zone_low:89.79,attractive_buy_zone_high:101.02};
  const {insert,fetch}=setup();
  db.rpc.mockImplementation(async name=>({data:name==='market_targets'?[{...w,report}]:true}));
  fetch.mockImplementation(async url=>Response.json({status:'success',data:url.includes('holidays')?[]:
    url.includes('timings')?[session]:{'BSE_EQ:TEST':{...raw,last_price:33.92}}}));
  vi.stubEnv('MARKET_AI_ENABLED','true');
  const ai=vi.spyOn(await import('../netlify/functions/_shared/aiResearchHandler'),'researchForOwner')
    .mockResolvedValue({statusCode:200,body:''});
  await monitor('owner');
  await monitor('owner');
  expect(ai).toHaveBeenCalledTimes(1);
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({alert_type:'FUNDAMENTAL_ALERT',severity:'WARNING'}));
  expect(insert).not.toHaveBeenCalledWith(expect.objectContaining({alert_type:'PRICE_TARGET'}));
});
