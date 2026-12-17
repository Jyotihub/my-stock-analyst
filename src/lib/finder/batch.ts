import { age } from './input';

export type Venue = 'NSE'|'BSE';
export type Entry = {symbol:string; exchange:Venue; strategy:string};
export type Listing = Entry & {isin:string; name:string};
export type Preview = {accepted:Listing[]; issues:string[]};

export function parseList(raw:string, venue:Venue):Entry[] {
  if (typeof raw !== 'string' || raw.length>12000 || !['NSE','BSE'].includes(venue))
    throw Error('Invalid list or exchange.');
  const lines = raw.replace(/^\uFEFF/,'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const csv = /^symbol\s*,\s*exchange(?:\s*,\s*strategy)?$/i.test(lines[0] || '');
  const entries = csv ? lines.slice(1) : lines.flatMap(l=>l.split(',')).filter(v=>v.trim());
  if (!entries.length || entries.length>50) throw Error('Enter 1–50 symbols per batch.');
  return entries.map((entry,i)=>{
    const parts = entry.split(csv ? ',' : ':').map(v=>v.trim());
    if (csv ? parts.length<2 || parts.length>3 : parts.length>2) throw Error('Invalid row '+(i+1));
    const symbol = (csv ? parts[0] : parts.at(-1)!).toUpperCase();
    const exchange = (csv ? parts[1] : parts.length===2 ? parts[0] : venue).toUpperCase();
    const strategy = csv ? parts[2] || '' : '';
    if (!/^[A-Z0-9&.-]{1,25}$/.test(symbol) || (exchange!=='NSE' && exchange!=='BSE') || strategy.length>80)
      throw Error('Check symbol and exchange on entry '+(i+1));
    return {symbol,exchange,strategy};
  });
}

export function resolveList(entries:Entry[], master:Listing[]):Preview {
  const lookup = new Map<string,Map<string,Listing>>();
  for (const item of master) {
    const key = item.exchange+':'+item.symbol;
    if (!lookup.has(key)) lookup.set(key,new Map());
    lookup.get(key)!.set(item.isin,item);
  }
  const accepted:Listing[] = [], issues:string[] = [];
  for (const entry of entries) {
    const key = entry.exchange+':'+entry.symbol;
    const matches = lookup.get(key);
    if (!matches || matches.size!==1) {
      issues.push(key+(matches?' is ambiguous':' was not found in eligible equities'));
      continue;
    }
    const listing = [...matches.values()][0];
    const prior = accepted.find(r=>r.isin===listing.isin);
    if (prior) {
      issues.push(key+' duplicates '+prior.exchange+':'+prior.symbol+' (same ISIN)');
      continue;
    }
    accepted.push({...listing,...entry});
  }
  return {accepted,issues};
}

export type Year = {
  period:string; sales:number|null; profit:number|null; eps:number|null;
  operating:number|null; cfo:number|null; assets:number|null; currentLiabilities:number|null;
};
export type Snapshot = {
  checked:string; years:Year[]; sector:string; profile:string; warnings:string[];
  close:number|null; tradingDay:string; sessions:number; sma:number|null; momentum:number|null;
  quarterly:number|null; pe:number|null; sectorPE:number|null; roce:number|null; roe:number|null;
  holders:{category:string; period:string; percent:number; change:number|null}[];
  actions:string[]; peers:string[];
};
export type Result = Snapshot | {error:string};
export type Batch = {
  processed:number; id:string; name:string; target:10|20; created_at:string; updated_at:string;
  status:'queued'|'running'|'paused'|'completed'; message:string|null;
  symbols:Listing[]; results:Record<string,Result>;
};

export function growth(from:number|null,to:number|null,years:number) {
  return from!==null && from>0 && to!==null && to>0 ? 100*((to/from)**(1/years)-1) : null;
}

export const batchWeights = {Growth:30,Returns:20,Cash:20,Valuation:15,Margins:5,Trend:10};
function award(x:number|null, levels:number[]) {
  return x===null ? 0 : levels.filter(level=>x>=level).length*5;
}

// Preliminary comparison only. Unknown inputs never gain points or satisfy a gate.
export function evaluate(s:Snapshot) {
  const latest = s.years[0];
  const history = s.years.slice(0,4);
  const consecutive = history.length===4 && history.slice(1).every((y,i)=>{
    const days = age(y.period,history[i].period);
    return days>=350 && days<=380;
  });
  const sales = consecutive ? growth(history[3].sales,latest.sales,3) : null;
  const eps = consecutive ? growth(history[3].eps,latest.eps,3) : null;
  const recent = history.slice(0,3);
  const cash = consecutive && recent.every(y=>y.cfo!==null && y.profit!==null && y.profit>0)
    ? recent.reduce((a,y)=>a+y.cfo!,0)/recent.reduce((a,y)=>a+y.profit!,0) : null;
  const margin = latest?.operating!=null && latest.sales!==null && latest.sales>0
    ? 100*latest.operating/latest.sales : null;
  const relative = s.pe!==null && s.pe>0 && s.sectorPE!==null && s.sectorPE>0 ? s.sectorPE/s.pe : null;
  const checkActions = s.actions?.some(a=>/split|bonus|rights/i.test(a));
  const breakdown = {
    Growth:award(sales,[12,18,25])+award(eps,[15,20,30]),
    Returns:award(s.roce,[15,20])+award(s.roe,[15,20]),
    Cash:award(cash,[0.7,0.8,0.9,1.1]),
    Valuation:award(relative,[0.8,1,1.2]),
    Margins:award(margin,[15]),
    Trend:checkActions ? 0 : award(s.momentum,[0])+(s.sma!==null && s.close!==null && s.close>s.sma ? 5 : 0),
  };
  const score = Object.values(breakdown).reduce((a,b)=>a+b,0);
  const verify:string[] = [], exclude:string[] = [];
  if (!s.sector) verify.push('Unknown sector');
  if (/bank|financial|insurance|lending|finance|nbfc/i.test(s.sector)) exclude.push('Needs financial-sector model');
  if (!consecutive || sales===null || eps===null || cash===null) verify.push('Need four comparable annual statements and positive earnings bases');
  if (!latest || age(latest.period,s.checked)>480) verify.push('Annual results stale or missing');
  if (s.close===null || s.sessions<61 || s.momentum===null || age(s.tradingDay,s.checked)>5) verify.push('Need recent close and 61 sessions');
  if (s.roce===null || s.roe===null || relative===null) verify.push('Check return ratios and positive company and sector P/E');
  if (sales!==null && sales<12) exclude.push('Sales CAGR below 12%');
  if (eps!==null && eps<15) exclude.push('EPS CAGR below 15%');
  if (cash!==null && cash<0.8) exclude.push('Three-year CFO/PAT below 0.8');
  if (latest?.cfo!=null && latest.cfo<=0) exclude.push('Non-positive latest operating cash flow');
  if (s.roce!==null && s.roce<15) exclude.push('Current ROCE below 15%');
  if (!verify.length && !exclude.length && score<60) exclude.push('Score below 60');
  return {score,breakdown,sales,eps,cash,margin,reasons:[...exclude,...verify],
    status:exclude.length?'Excluded':verify.length?'Verify':'Candidate'};
}
export function ranking(batch: Batch) {
  const rows = batch.symbols.map(listing=>{
    const item:Result|undefined = batch.results[listing.isin];
    const snapshot = item && !('error' in item) ? item : undefined;
    const assessment = snapshot && evaluate(snapshot);
    return {listing,snapshot,assessment,error:item && 'error' in item ? item.error : undefined};
  });
  return rows.sort((a,b)=>Number(b.assessment?.status==='Candidate')-Number(a.assessment?.status==='Candidate')
    || (b.assessment?.score??-1)-(a.assessment?.score??-1) || a.listing.isin.localeCompare(b.listing.isin));
}
export function finalists(batch:Batch) {
  return ranking(batch).filter(r=>r.assessment?.status==='Candidate').slice(0,batch.target);
}
