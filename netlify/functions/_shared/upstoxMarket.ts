import { master, summarise } from './upstox';
import { indiaToday } from '../../../src/lib/finder/input';
import type { Listing, Venue } from '../../../src/lib/finder/batch';
import type { NormalizedMarketQuote } from './marketProviders';
import { supabaseAdmin as db } from './authGuard';
import { isStale } from '../../../src/lib/quoteTime';

export type Target = {symbol:string; exchange:Venue; isin?:string; instrument_key?:string};
export const ticker = (s:Target)=>s.exchange+':'+s.symbol;
const key = (s:Listing)=>s.exchange+'_EQ|'+s.isin;
export class TokenError extends Error {}
export async function requestData(path:string, endpoint:string) {
  const token=process.env.UPSTOX_ANALYTICS_TOKEN?.trim();
  if(Date.parse(process.env.UPSTOX_TOKEN_EXPIRES_AT||'')<=Date.now()) throw new TokenError('Analytics Token expired');
  if (!token) throw new TokenError('Missing Analytics Token');
  for(let i=0;i<3;i++){
    const limit=await db.rpc('reserve_upstox',{endpoint});
    if(limit.error || !limit.data) throw Error('Upstox request budget unavailable');
    let status=0;
    let body;
    try {
      const response=await fetch('https://api.upstox.com'+path,{
        headers:{Authorization:'Bearer '+token,Accept:'application/json'},
        redirect:'error',signal:AbortSignal.timeout(7000)
      });
      status=response.status;
      if(response.ok) body=await response.json();
    } catch { status=0; }
    if(status===200 && body?.status==='success' && body.data!=null) {
      await db.from('market_usage').update({status}).eq('id',limit.data);
      return body.data;
    }
    await db.from('market_usage').update({status:status===200?-1:status}).eq('id',limit.data);
    if(status===401 || status===403) throw new TokenError('Analytics Token rejected');
    if(status && status<500 && status!==429 && status!==408) break;
    if(i<2) await new Promise(resolve=>setTimeout(resolve,500*2**i+Math.random()*200));
  }
  throw Error('Upstox unavailable');
}

export async function resolveTargets(items:Target[]) {
  const result:Listing[]=[];
  for(const exchange of ['NSE','BSE'] as const){
    const group=items.filter(s=>s.exchange===exchange);
    if(!group.length) continue;
    const directory=await master(exchange).catch(()=>[]);
    for(const s of group){
      const matches=directory.filter(row=>row.symbol===s.symbol);
      const row=matches[0];
      if(matches.length===1 && (!s.isin || s.isin===row.isin) &&
        (!s.instrument_key || s.instrument_key===key(row))) result.push(row);
    }
  }
  return result;
}
const positive=(x:unknown)=>typeof x==='number' && x>=0.01 && x<1e12?x:null;
export function normalize(row:Listing,q:any,now=Date.now()) {
  if(typeof q?.last_trade_time!=='number' && (typeof q?.last_trade_time!=='string' ||
    !/^\d{13}$/.test(q.last_trade_time))) return;
  const time=Number(q.last_trade_time);
  const cmp=positive(q?.last_price);
  if(!cmp || q.instrument_token!==key(row) || q.symbol!==row.symbol ||
     !Number.isSafeInteger(time) || time<1e12 || time>now) return;
  const provider_at=new Date(time).toISOString();
  return {
    symbol:row.symbol,exchange:row.exchange,isin:row.isin,instrument_key:key(row),
    company_name:row.name,cmp,provider_at,fetched_at:new Date(now).toISOString(),
    data_source:'Upstox',is_realtime:now-time<=300000,
    prev_close:positive(q.ohlc?.close),day_high:positive(q.ohlc?.high),day_low:positive(q.ohlc?.low),
    volume:Number.isSafeInteger(q.volume)&&q.volume>=0?q.volume:null
  };
}
type Price=NonNullable<ReturnType<typeof normalize>>;
export function asQuote(price:Price):NormalizedMarketQuote {
  return {sector:'Unclassified',market_cap_category:null,market_cap_cr:null,
    week_52_high:null,week_52_low:null,pe_ratio:null,pb_ratio:null,roe_pct:null,roce_pct:null,
    eps:null,debt_to_equity:null,revenue_growth_3y_pct:null,profit_growth_3y_pct:null,
    promoter_holding_pct:null,promoter_pledge_pct:null,...price,is_stale:isStale(price.provider_at)};
}

export class UpstoxMarketDataProvider {
  async quotes(items:Target[]){
    const unique=[...new Map(items.map(s=>[ticker(s),s])).values()];
    const rows=await resolveTargets(unique);
    const quotes=new Map<string,Price>();
    for(let i=0;i<rows.length;i+=500){
      const batch=rows.slice(i,i+500);
      let data;
      try {
        data=await requestData('/v2/market-quote/quotes?instrument_key='+batch.map(key).map(encodeURIComponent).join(','),'quotes');
      } catch(e) {
        if(e instanceof TokenError) throw e;
        continue;
      }
      const valid:Price[]=[];
      for(const row of batch){
        const price=normalize(row,data[row.exchange+'_EQ:'+row.symbol]);
        if(price) valid.push(price);
      }
      if(!valid.length) continue;
      const saved=await db.from('stock_prices').upsert(valid,{onConflict:'symbol,exchange',defaultToNull:false}).select();
      if(saved.error) throw Error('Quote cache unavailable');
      for(const price of saved.data) quotes.set(ticker(price),price);
    }
    return quotes;
  }
  async quote(item:Target){
    const cached=await db.from('stock_prices').select('*').eq('symbol',item.symbol)
      .eq('exchange',item.exchange).eq('data_source','Upstox').maybeSingle();
    const age=Date.now()-Date.parse(cached.data?.fetched_at);
    if(age>=0 && age<60000 && !isStale(cached.data.provider_at)) return asQuote(cached.data);
    const price=(await this.quotes([item])).get(ticker(item));
    if(!price) throw Error('No verified Upstox quote');
    return asQuote(price);
  }
  async candles(item:Target,intraday:boolean){
    const [row]=await resolveTargets([item]);
    if(!row) throw Error('Unknown listing');
    const today=indiaToday();
    const from=new Date(Date.parse(today)-365*86400000).toISOString().slice(0,10);
    const id=encodeURIComponent(key(row));
    const path=intraday?'intraday/'+id+'/minutes/5':id+'/days/1/'+today+'/'+from;
    const prices=await requestData('/v3/historical-candle/'+path,'candles');
    if(!Array.isArray(prices.candles)) throw Error('Invalid candles');
    if(intraday) return {candles:prices.candles};
    const {sma,momentum,sessions,tradingDay}=summarise({prices},today);
    return {candles:prices.candles,sma,momentum,sessions,tradingDay};
  }
}
export const upstox=new UpstoxMarketDataProvider();
