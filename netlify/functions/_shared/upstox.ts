import { gunzipSync } from 'node:zlib';
import { age, indiaToday } from '../../../src/lib/finder/input';
import { growth, type Listing, type Snapshot, type Venue } from '../../../src/lib/finder/batch';

type ObjectRow = Record<string,unknown>;
const object = (x:unknown):ObjectRow => x && typeof x==='object' && !Array.isArray(x) ? x as ObjectRow : {};
const list = (x:unknown) => Array.isArray(x) ? x.map(object) : [];
const str = (x:unknown) => typeof x==='string' ? x.trim() : '';
export function numeric(x:unknown) {
  const v = typeof x==='number' ? x : /^-?\d+(\.\d+)?%?$/.test(str(x)) ? Number(str(x).replace('%','')) : NaN;
  return Number.isFinite(v) ? v : null;
}
export function date(x:unknown) {
  const match = /^([A-Za-z]{3}) (\d{4})$/.exec(str(x));
  if (!match) return '';
  const m = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(match[1]);
  return m<0 ? '' : new Date(Date.UTC(+match[2],m+1,0)).toISOString().slice(0,10);
}
export function series(rows:unknown,category:string,asOf:string) {
  const values = new Map<string,number>();
  const row = list(rows).find(r=>r.category===category || r.particular===category);
  for (const item of list(row?.history)) {
    const period = date(item.period);
    const amount = numeric(item.value);
    if (period && period<=asOf && amount!==null) values.set(period,amount);
  }
  return values;
}
const descending = (data:Map<string,number>)=>[...data.keys()].sort().reverse();

export function listings(data:unknown,exchange:Venue):Listing[] {
  return list(data).flatMap(r=>{
    const isin=str(r.isin), symbol=str(r.trading_symbol).toUpperCase();
    if (r.segment!==exchange+'_EQ' || r.instrument_key!==exchange+'_EQ|'+isin ||
        !/^INE[A-Z0-9]{8}\d$/.test(isin) || !symbol || !str(r.name) ||
        (exchange==='NSE' && r.instrument_type!=='EQ') || /ETF|BOND|DEBT|REIT|INVIT/i.test(str(r.instrument_type))) return [];
    return [{isin,symbol,exchange,name:str(r.name),strategy:''}];
  });
}

const masters = new Map<Venue,{day:string;rows:Listing[]}>();
export async function master(exchange:Venue) {
  const cached = masters.get(exchange);
  if (cached?.day===indiaToday()) return cached.rows;
  const response = await fetch('https://assets.upstox.com/market-quote/instruments/exchange/'+exchange+'.json.gz',
    {signal:AbortSignal.timeout(12000),redirect:'error'});
  if (!response.ok) throw Error('Instrument directory unavailable');
  const bytes = Buffer.from(await response.arrayBuffer());
  const raw = bytes[0]===31 && bytes[1]===139 ? gunzipSync(bytes,{maxOutputLength:128*1024*1024}) : bytes;
  const rows = listings(JSON.parse(raw.toString('utf8')),exchange);
  if (!rows.length) throw Error('Empty directory');
  masters.set(exchange,{day:indiaToday(),rows});
  return rows;
}

export type Parts = Partial<Record<'profile'|'annual'|'quarter'|'balance'|'cash'|'ratios'|'ownership'|'actions'|'peers'|'prices',unknown>>;
export function summarise(parts:Parts,checked:string,warnings:string[]=[]):Snapshot {
  function statement(key:'annual'|'quarter'|'balance'|'cash') {
    const data=object(parts[key]);
    if (data.type==='consolidated' && data.units_in==='crore' &&
        data.time_period===(key==='quarter'?'quarterly':'yearly')) return data;
    warnings.push(key+' statement missing or incompatible');
    return {};
  }
  const annual=statement('annual'), quarter=statement('quarter'), cash=statement('cash'), balance=statement('balance');
  const history=(data:unknown,name:string)=>series(data,name,checked);
  const revenue=history(annual.income_statement,'revenue');
  const profit=history(annual.income_statement,'net_profit');
  const operating=history(annual.income_statement,'operating_profit');
  const eps=history(annual.full_statement,'EPS - Diluted');
  const cfo=history(cash.cash_flow,'operating');
  const assets=history(balance.full_statement,'Total Assets');
  const liabilities=history(balance.full_statement,'Current Liabilities');
  const years=descending(revenue).slice(0,6).map(period=>({
    period,sales:revenue.get(period)!,profit:profit.get(period)??null,operating:operating.get(period)??null,
    eps:eps.get(period)??null,cfo:cfo.get(period)??null,assets:assets.get(period)??null,
    currentLiabilities:liabilities.get(period)??null,
  }));
  const qs=history(quarter.income_statement,'revenue');
  const last=descending(qs)[0];
  const previous=last && String(+last.slice(0,4)-1)+last.slice(4);
  const quarterly=last && age(last,checked)<160 ? growth(qs.get(previous)??null,qs.get(last)!,1) : null;
  const ratio=(key:string,field='company_value')=>numeric(list(parts.ratios).find(r=>r.name===key)?.[field]);
  const holders=list(parts.ownership).flatMap(r=>{
    const values=history(parts.ownership,str(r.category));
    const [period,prior]=descending(values);
    if (!period) return [];
    const percent=values.get(period)!;
    return [{category:str(r.category),period,percent,change:prior?percent-values.get(prior)!:null}];
  });
  const closeByDate=new Map<string,number>();
  const candles=object(parts.prices).candles;
  if (Array.isArray(candles)) for (const row of candles) {
    if (!Array.isArray(row)) continue;
    const day=str(row[0]).slice(0,10), close=numeric(row[4]);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && day<=checked &&
        age(day,checked)<=365 && close!==null && close>0) closeByDate.set(day,close);
  }
  const days=descending(closeByDate);
  const closes=days.map(d=>closeByDate.get(d)!);
  const close=closes[0]??null;
  const sma=closes.length>=200 ? closes.slice(0,200).reduce((a,b)=>a+b,0)/200 : null;
  const momentum=days.length>=61 && age(days[60],checked)<=110 ? growth(closes[60],close,1) : null;
  const actions=list(parts.actions).map(a=>[str(a.name),str(a.expiry_date),str(a.ratio)].join(' ').trim()).slice(0,8);
  if (actions.some(a=>/split|bonus|rights/i.test(a)))
    warnings.push('Trend points withheld. Check share adjustments before using price and EPS trends.');
  if (!years.length && close===null) throw Error('No usable earnings or candles');
  return {
    checked,years,quarterly,holders,actions,close,sma,momentum,sessions:days.length,tradingDay:days[0]||'',
    sector:str(object(parts.profile).sector),profile:str(object(parts.profile).company_profile).slice(0,800),
    pe:ratio('P/E'),sectorPE:ratio('P/E','sector_value'),roce:ratio('ROCE'),roe:ratio('ROE'),
    peers:list(parts.peers).map(r=>str(r.instrument_key)).filter(Boolean).slice(0,8),
    warnings:[...new Set(warnings)],
  };
}

export class ProviderPause extends Error {}

export function listingPaths(listing:Listing,checked:string) {
  const from=new Date(Date.parse(checked)-364*86400000).toISOString().slice(0,10);
  const base='/v2/fundamentals/'+listing.isin+'/';
  const key=encodeURIComponent(listing.exchange+'_EQ|'+listing.isin);
  const paths:Record<keyof Parts,string>={
    profile:base+'profile',
    annual:base+'income-statement?type=consolidated&time_period=yearly&fs=true',
    quarter:base+'income-statement?type=consolidated&time_period=quarterly&fs=true',
    balance:base+'balance-sheet?type=consolidated&fs=true',
    cash:base+'cash-flow?type=consolidated&fs=true',
    ratios:base+'key-ratios',ownership:base+'share-holdings',actions:base+'corporate-actions',
    peers:base+'competitors',prices:'/v3/historical-candle/'+key+'/days/1/'+checked+'/'+from,
  };
  return paths;
}

export async function analyseListing(listing:Listing,token:string) {
  const checked=indiaToday();
  const paths=listingPaths(listing,checked);
  const parts:Parts={}, warnings:string[]=[];
  const endpoints=Object.keys(paths) as (keyof Parts)[];
  // Cap concurrency and space requests. Never follow redirects with a bearer token.
  for (let i=0;i<endpoints.length;i+=2) {
    await Promise.all(endpoints.slice(i,i+2).map(async name=>{
      try {
        const response=await fetch('https://api.upstox.com'+paths[name],{
          method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},
          signal:AbortSignal.timeout(8500),redirect:'error',
        });
        if ([401,403].includes(response.status)) throw new ProviderPause('Check Analytics Token and endpoint access.');
        if (response.status===429) throw new ProviderPause('Provider rate limit. Wait before resuming.');
        if (!response.ok) { warnings.push(name+' unavailable (HTTP '+response.status+')'); return; }
        const body=object(await response.json());
        if (body.status==='success' && body.data!=null) parts[name]=body.data;
        else warnings.push(name+' response unavailable');
      } catch(e) {
        if (e instanceof ProviderPause) throw e;
        warnings.push(name+' unavailable');
      }
    }));
    await new Promise(resolve=>setTimeout(resolve,300));
  }
  if (!Object.keys(parts).length) throw new ProviderPause('Upstox unavailable. Check access and resume.');
  return summarise(parts,checked,warnings);
}
