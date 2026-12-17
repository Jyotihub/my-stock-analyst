import type { Target } from './upstoxMarket';
export type Session={exchange:string; start_time:number; end_time:number};
export type Watch=Target & {enabled:boolean; preferred:number; strong:number; dynamic:number; deep:number};
export function openSession(s:Session,exchange:string,now:number){
  return s?.exchange===exchange && Number.isSafeInteger(s.start_time) && Number.isSafeInteger(s.end_time)
    && now>=s.start_time && now<s.end_time;
}
export function signal(w:Watch,q:{cmp:number;provider_at:string|null;prev_close:number|null;data_source:string},
                       sessions:Session[],now=Date.now()){
  const time=Date.parse(q.provider_at||'');
  if(!w.enabled || q.data_source!=='Upstox' || !Number.isFinite(q.cmp) || q.cmp<=0 ||
    time>now || now-time>300000 || !sessions.some(s=>openSession(s,w.exchange,now)&&time>=s.start_time)) return;
  const hit=(n:number)=>Number.isFinite(n)&&n>=q.cmp;
  const zone=hit(w.strong)?'manual strong':hit(w.deep)?'dynamic strong':
    hit(w.preferred)?'manual preferred':hit(w.dynamic)?'dynamic preferred':null;
  if(zone) return {zone,significant:!!q.prev_close && q.prev_close>0 && q.cmp<=0.95*q.prev_close};
}

type Holiday={date:string;closed_exchanges:string[];open_exchanges:Session[]};
export function tradingSessions(day:string,timings:Session[],holidays:Holiday[]){
  if(!Array.isArray(timings)||!Array.isArray(holidays)) throw Error('Calendar unavailable');
  const exceptions=holidays.filter(h=>h.date===day);
  return ['NSE','BSE'].flatMap(exchange=>{
    if(exceptions.some(h=>h.closed_exchanges.includes(exchange))) return [];
    const special=exceptions.flatMap(h=>h.open_exchanges.filter(s=>s.exchange===exchange));
    return special.length?special:timings.filter(s=>s.exchange===exchange);
  });
}
