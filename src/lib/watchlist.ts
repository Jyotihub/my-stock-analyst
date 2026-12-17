import { decide, type Levels } from './entryPolicy';
﻿import type { StockPrice } from '../types/database';

export type Stock = {symbol:string;exchange:'NSE'|'BSE';company_name:string};
export type WatchRow = Stock & {id:string;preferred_buy_price:number|null;strong_buy_price:number|null};
export type Hours = {exchange:string;start_time:number;end_time:number};
export type Disclosure = {symbol:string;investor_id:string;holding_pct:number;change_status:string;
  source_url:string|null;quarter_label:string;investor_profiles:{investor_name:string;sync_quarter_label:string|null}|null};
export type Report = Levels & Pick<Stock,'symbol'|'exchange'> & {created_at:string;bull_case:{thesis?:string}|null;
  bear_case:{thesis?:string}|null;key_risks:string[];stock_research:{beginner_summary:string;
  fundamental_analysis:{business_model?:string}}|null;attractive_buy_zone_high:number|null;strong_buy_zone_high:number|null};
export const key=(row:Pick<Stock,'symbol'|'exchange'>)=>row.symbol+':'+row.exchange;

export function entry(row:WatchRow,price:StockPrice|undefined,hours:Hours[]|null,now:number,report?:Report){
  const age=now-Date.parse(report?.created_at||'');
  const current=age>=0 && age<90*86400000?report:undefined;
  const automatic=!row.preferred_buy_price && !row.strong_buy_price && !!current;
  const preferred=automatic?report?.attractive_buy_zone_high:row.preferred_buy_price;
  const strong=automatic?report?.strong_buy_zone_high:row.strong_buy_price;
  const rejected=automatic&&(current?.entry_policy?.version!==2||current.entry_policy.reasons.length);
  const limits={preferred:rejected?null:preferred,strong:rejected?null:strong,automatic,preferredLow:automatic?current?.attractive_buy_zone_low:null,
    strongLow:automatic?current?.strong_buy_zone_low:null};
  const time=Date.parse(price?.provider_at||'');
  if(!price || key(price)!==key(row) || price.data_source!=='Upstox' ||
    !Number.isFinite(price.cmp) || price.cmp<=0 || !Number.isFinite(time) || time>now || !hours)
    return {...limits,status:'Unverified'};
  const session=hours.find(h=>h.exchange===row.exchange && h.start_time<=now && h.end_time>now);
  if(!session) return {...limits,status:'Closed'};
  if(time<session.start_time || now-time>300000) return {...limits,status:'Stale'};
  const status=decide(price.cmp,current,{preferred:row.preferred_buy_price,strong:row.strong_buy_price});
  if(automatic&&/review/i.test(status)) return {...limits,preferred:null,strong:null,status};
  if(status!=='Watching') return {...limits,status};
  const target=preferred||strong;
  return {...limits,status:target && target>0 && price.cmp>target?((price.cmp/target-1)*100).toFixed(2)+'% above':'Watching'};
}

// Smart Money records use NSE tickers. Never infer BSE identity by ticker alone.
export function investors(row:Stock,prices:Record<string,StockPrice>,ordered:Disclosure[]){
  const isin=prices[key(row)]?.isin;
  const symbol=row.exchange==='NSE'?row.symbol:isin?Object.values(prices).find(p=>p.exchange==='NSE'&&p.isin===isin)?.symbol:null;
  const seen=new Set<string>();
  return ordered.filter(d=>{
    if(!symbol || d.symbol!==symbol || seen.has(d.investor_id)) return false;
    const profile=d.investor_profiles;
    if(!profile || (profile.sync_quarter_label && profile.sync_quarter_label!==d.quarter_label)) return false;
    seen.add(d.investor_id);
    return d.change_status!=='EXITED' && d.holding_pct>0 && d.holding_pct<=100 && /^https?:\/\//i.test(d.source_url||'');
  });
}
