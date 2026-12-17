import { expect, test, vi, afterEach } from 'vitest';
import { indicators, metrics } from '../netlify/functions/_shared/researchMetrics';
import { validTrade } from '../netlify/functions/_shared/researchEvidence';
import { researchForOwner } from '../netlify/functions/_shared/aiResearchHandler';
import { indiaToday } from '../src/lib/finder/input';
import type { Parts } from '../netlify/functions/_shared/upstox';

const mock=vi.hoisted(()=>({from:vi.fn(),request:vi.fn(),quotes:vi.fn(),ai:vi.fn()}));
vi.mock('../netlify/functions/_shared/authGuard',()=>({supabaseAdmin:{from:mock.from}}));
vi.mock('../netlify/functions/_shared/rateLimiter',()=>({checkRateLimit:async()=>true}));
vi.mock('../netlify/functions/_shared/geminiChat',()=>({requestGeminiChatCompletion:mock.ai}));
vi.mock('../netlify/functions/_shared/tavilySearch',()=>({searchTavily:async()=>[{url:'https://example.org/source'}]}));
vi.mock('../netlify/functions/_shared/upstoxMarket',()=>({
  requestData:mock.request,upstox:{quotes:mock.quotes},ticker:()=> 'TEST',
  resolveTargets:async()=>[listing],TokenError:class extends Error{}
}));
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks()});
const listing={symbol:'TEST',exchange:'NSE',isin:'INE000Z01019',name:'Test Ltd'} as const;
const day=indiaToday();
const year=+day.slice(0,4)-(day.slice(5,10)<'03-31'?1:0);
const meta={units_in:'crore',time_period:'yearly',type:'consolidated'};
const history=Array.from({length:6},(_,i)=>({period:'Mar '+(year-i),total_asset:150,total_liability:50}));
const line=(name:string,value:number,rate=1)=>({category:name,particular:name,history:history.map(({period},i)=>({period,value:value/rate**i}))});
const prices={candles:Array.from({length:210},(_,i)=>[new Date(Date.parse(day)-i*86400000).toISOString(),1,1,1,210-i])};
const parts:Parts={
  annual:{...meta,income_statement:[line('revenue',100,1.1),line('net_profit',20,1.2)],
    full_statement:[line('EPS - Diluted',10),line('EBIT',25)]},
  cash:{...meta,cash_flow:[line('operating',15)],full_statement:[line('Capital Expenditure',-5)]},
  balance:{...meta,history,full_statement:[line('Total Assets',150),line('Current Liabilities',25),line('Total Debt',30)]},
  ratios:[{name:'P/E',sector_value:'20'}],actions:[],prices
};
test('calculates growth, return ratios, cash flow and transparent sector multiples',()=>{
  const data=metrics(parts,day,{peers:[1,2,3].map(n=>({isin:String(n),pe:20}))});
  expect(data.salesCagr).toBeCloseTo(10);
  expect(data.profitCagr).toBeCloseTo(20);
  expect(data.history[0]).toMatchObject({roe:20,roce:20,debtEquity:0.3,fcf:10});
  expect(data.valuation?.base).toBeCloseTo((Math.round(150/1.13**5*100)/100*20+200*30)/50,2);
  expect(metrics(parts,day).valuation).toBeNull();
});
test('missing line items remain null and split risk suppresses levels',()=>{
  const data=metrics({...parts,balance:{...meta,history},cash:meta,actions:[{name:'Stock Split'}]},day);
  expect(data.history[0]).toMatchObject({debtEquity:null,fcf:null,roce:null});
  expect(data.valuation).toBeNull();
});
test('sorts and deduplicates daily bars and respects minimum indicator periods',()=>{
  const t=indicators({candles:[...prices.candles,prices.candles[0]]},day);
  expect(t).toMatchObject({sessions:210,sma50:185.5,sma200:110.5,rsi14:100,macd:7,signal:7});
  expect(indicators({candles:prices.candles.slice(0,10)},day)).toMatchObject({macd:null,rsi14:null,sma50:null});
});
const quote={...listing,cmp:190,instrument_key:'NSE_EQ|'+listing.isin,provider_at:new Date().toISOString()};
test('rejects stale or mismatched research prices',()=>{
  const now=Date.now();
  const hours=[{exchange:'NSE',start_time:now-600000,end_time:now+60000}];
  expect(validTrade(listing,{...quote,provider_at:new Date(now-301000).toISOString()},hours,now)).toBe(false);
  expect(validTrade(listing,{...quote,instrument_key:'BSE_EQ|'+listing.isin},[],now)).toBe(false);
  expect(validTrade(listing,{...quote,provider_at:new Date(now-86400001).toISOString()},[],now)).toBe(false);
});
test('report persists computed values despite conflicting model output and rejects invented links',async()=>{
  vi.stubEnv('OPENAI_API_KEY','mock');vi.stubEnv('TAVILY_API_KEY','mock');
  mock.request.mockImplementation(async(path:string)=>{
    if(path.includes('/market/')) return [];
    if(path.includes('income-statement')) return parts.annual;
    if(path.includes('key-ratios')) return parts.ratios;
    if(path.includes('historical-candle')) return prices;
    return [];
  });
  mock.quotes.mockResolvedValue(new Map([['TEST',quote]]));
  mock.ai.mockResolvedValue(JSON.stringify({verdict:'HOLD',beginner_summary:'Example',cmp_at_analysis:1,
    fair_value_estimate:999,bull_case:{target_price:999},news_analysis:[{headline:'Fake',impact:'x',source_url:'https://invented.example'}]}));
  mock.from.mockImplementation(()=>({
    select(){return this},eq(){return this},order(){return this},maybeSingle:async()=>({data:null}),
    insert:(value:unknown)=>({select:()=>({single:async()=>({data:value})})})
  }));
  const response=await researchForOwner({id:'owner'},listing);
  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body!)).toMatchObject({recommendation:{cmp_at_analysis:190,fair_value_estimate:null,attractive_buy_zone_high:null,strong_buy_zone_high:null,bull_case:{target_price:null}},
    research:{evidence:{technical:{sma50:185.5}},news_analysis:[]}});
});

test('uses historical multiples and explicit equity cash flows, flags disagreement',()=>{
  const monthly={candles:history.map((_,i)=>[(year-i)+'-08-01',1,1,1,200])};
  const data=metrics({...parts,cash:{...parts.cash!,full_statement:[line('Capital Expenditure',-5),line('Net Borrowings',0)]}},day,
    {monthly,peers:[1,2,3].map(i=>({isin:String(i),pe:90}))});
  expect(data.model.methods[0].value).toBe(200);
  // Constant EPS and rising profit imply per-share cash flows of 5, 6 and 7.2.
  expect(data.model.methods[1].value).toBeCloseTo(6*1.03/0.10,2);
  expect(data.model.weight).toBe(100);
  expect(data.model.reasons.join(' ')).toContain('twice');
});
