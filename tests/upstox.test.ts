import { expect,test,vi,afterEach } from 'vitest';
import { analyseListing,listings,summarise,ProviderPause,type Parts } from '../netlify/functions/_shared/upstox';
import { parseList,resolveList,ranking,finalists,evaluate,type Batch } from '../src/lib/finder/batch';

const entry={symbol:'TEST',exchange:'NSE',name:'Company',isin:'INE000Z01019',strategy:''} as const;
const date='2026-06-30';
function series(category:string,values:number[]) {
  return {category,history:values.map((value,i)=>({period:'Mar '+(2026-i),value}))};
}
const meta={type:'consolidated',units_in:'crore',time_period:'yearly'};
const parts:Parts={
  annual:{...meta,income_statement:[
    series('revenue',[200,155,130,100]),series('net_profit',[40,32,24,19]),series('operating_profit',[50,40,30,20])],
    full_statement:[{particular:'EPS - Diluted',history:series('',[20,16,12,9]).history.reverse()}]},
  quarter:{...meta,time_period:'quarterly',income_statement:[series('revenue',[50,40])]},
  balance:{...meta,full_statement:[{particular:'Total Assets',history:series('',[500,450]).history}]},
  cash:{...meta,cash_flow:[series('operating',[45,36,28,25])]},
  prices:{candles:Array.from({length:205},(_,i)=>[new Date(Date.parse(date)-i*86400000).toISOString(),1,1,1,450-i,100,0]).reverse()},
  profile:{sector:'Engineering',sector_market_cap_inr:{value:99999}},
  ownership:[series('promoters',[50,49])],
  ratios:[{name:'ROE',company_value:'22.2%'},{name:'ROCE',company_value:'23.9%'},
    {name:'P/E',company_value:'16.5',sector_value:'23.3'}],
  peers:[{instrument_key:'NSE_EQ|INE000Z01027'}],actions:[{name:'Dividend',expiry_date:'2026-06-01'}],
};
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

test('input supports pasted symbols, venue overrides, CSV and enforced 50 limit',()=>{
  expect(parseList('test, NSE:ABC\nBSE:DEF','BSE').map(e=>e.exchange)).toEqual(['BSE','NSE','BSE']);
  expect(parseList('symbol,exchange,strategy\r\nABC,NSE,Quality','BSE')[0].strategy).toBe('Quality');
  expect(()=>parseList('INVALID:X','NSE')).toThrow();
  expect(()=>parseList(Array(51).fill('X').join(','),'NSE')).toThrow();
  expect(parseList(Array(50).fill('X').join(','),'NSE')).toHaveLength(50);
});
test('no exchange substitution, ambiguous matches or duplicate ISINs',()=>{
  const master=[entry,{...entry,exchange:'BSE' as const,symbol:'TESTB'}];
  const result=resolveList(parseList('BSE:TESTB,NSE:TEST,BSE:TEST','NSE'),master);
  expect(result.accepted).toHaveLength(1);
  expect(result.accepted[0].exchange).toBe('BSE');
  expect(result.issues).toHaveLength(2);
  expect(resolveList([entry],[entry,{...entry,isin:'INE000Z01027'}]).accepted).toHaveLength(0);
  const inst={segment:'NSE_EQ',instrument_type:'EQ',instrument_key:'NSE_EQ|'+entry.isin,isin:entry.isin,trading_symbol:'TEST',name:'Company'};
  expect(listings([inst,{...inst,segment:'NSE_FO'}],'NSE')).toEqual([entry]);
});
test('financial periods are aligned by date and candle chronology, with no fabricated fields',()=>{
  const s=summarise(parts,date);
  expect(s.years[0]).toMatchObject({eps:20,cfo:45,assets:500,currentLiabilities:null});
  expect(s).toMatchObject({quarterly:25,pe:16.5,roce:23.9,close:450,sessions:205});
  expect(s.holders[0].change).toBe(1);
  expect(evaluate(s).cash).toBeCloseTo(109/96);
  expect(evaluate(s).status).toBe('Candidate');
  expect(evaluate(s).score).toBeLessThanOrEqual(100);
});
test('industry and cash checks, incomplete statements, missing ratios and stale prices',()=>{
  const s=summarise(parts,date);
  expect(evaluate({...s,sector:'Banking'}).status).toBe('Excluded');
  expect(evaluate({...s,pe:null}).status).toBe('Verify');
  expect(evaluate({...s,tradingDay:'2025-03-31'}).status).toBe('Verify');
  expect(evaluate(summarise({...parts,annual:{...meta,units_in:'lakh'}},date)).status).toBe('Verify');
  expect(evaluate(summarise({...parts,cash:{...meta,cash_flow:[series('operating',[-5,35,30,19])]}},date)).status).toBe('Excluded');
});
test('stable top 10/20 of 50 and never backfill with excluded names or failed rows',()=>{
  const symbols=Array.from({length:50},(_,i)=>({...entry,isin:String(i).padStart(2,'0')}));
  const results=Object.fromEntries(symbols.map(r=>[r.isin,summarise(parts,date)]));
  const batch={symbols,results,target:10} as Batch;
  expect(finalists(batch)).toHaveLength(10);
  expect(finalists({...batch,target:20})).toHaveLength(20);
  expect(ranking({...batch,symbols:[...symbols].reverse()})[0].listing.isin).toBe('00');
  expect(finalists({...batch,results:{'01':results['01'],'02':{error:'failed'}}})).toHaveLength(1);
  expect(finalists({...batch,results:{}})).toHaveLength(0);
});
test.each([401,403,429])('pause on HTTP %s and never include credential in errors',async status=>{
  const request=vi.fn(async()=>new Response('private',{status}));
  vi.stubGlobal('fetch',request);
  await expect(analyseListing(entry,'fake-token')).rejects.toBeInstanceOf(ProviderPause);
  expect(request).toHaveBeenCalledTimes(2);
});
test('requests only read-only endpoints with exact exchange and deadlines',async()=>{
  vi.useFakeTimers();
  vi.setSystemTime(new Date(date));
  const paths:string[]=[];
  vi.stubGlobal('fetch',async(url:string,init:RequestInit)=>{
    paths.push(url);
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('error');
    return Response.json({status:'success',data:url.includes('historical-candle')?parts.prices:{}});
  });
  const task=analyseListing({...entry,exchange:'BSE'},'fake-token');
  await vi.runAllTimersAsync();
  expect((await task).close).toBe(450);
  expect(paths).toHaveLength(10);
  expect(paths.at(-1)).toContain('BSE_EQ%7C'+entry.isin);
  expect(paths.every(x=>x.startsWith('https://api.upstox.com/') && !x.includes('fake-token'))).toBe(true);
});
