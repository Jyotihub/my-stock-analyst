import { indiaToday } from '../../../src/lib/finder/input';
import { investors, type Disclosure } from '../../../src/lib/watchlist';
import { supabaseAdmin as db } from './authGuard';
import { numeric, master, listingPaths, type Parts } from './upstox';
import { requestData, resolveTargets, ticker, TokenError, upstox, type Target } from './upstoxMarket';
import { openSession, tradingSessions, type Session } from './marketSignals';
import { metrics } from './researchMetrics';

export function validTrade(item:Target,quote:{provider_at:string|null;cmp:number;instrument_key:string;isin:string},
                           hours:Session[],now=Date.now()){
  const trade=Date.parse(quote.provider_at||'');
  const session=hours.find(h=>openSession(h,item.exchange,now));
  return quote.isin===item.isin && quote.instrument_key===item.exchange+'_EQ|'+item.isin &&
    Number.isFinite(quote.cmp)&&quote.cmp>0&&trade<=now&&
    (session?trade>=session.start_time&&now-trade<=300000:now-trade<=86400000);
}

export async function collectEvidence(owner:string,item:Target){
  const [listing]=await resolveTargets([item]);
  if(!listing) throw Error('UPSTREAM: Cannot verify this listing in the Upstox directory.');
  const day=indiaToday();
  const paths=listingPaths(listing,day);
  const parts:Parts={};
  const names=(Object.keys(paths) as (keyof Parts)[]);
  const missing:string[]=[];
  for(let i=0;i<names.length;i+=3){
    await Promise.all(names.slice(i,i+3).map(async name=>{
      try { parts[name]=await requestData(paths[name],name==='prices'?'candles':'fundamentals'); }
      catch(e){
        if(e instanceof TokenError) throw e;
        missing.push(name);
      }
    }));
  }
  const peerIds=new Set<string>();
  if(Array.isArray(parts.peers)) for(const peer of parts.peers){
    const isin=/^(?:BSE|NSE)_EQ\|(INE[A-Z0-9]{8}\d)$/.exec(peer?.instrument_key)?.[1];
    if(isin&&isin!==listing.isin) peerIds.add(isin);
  }
  const peers:{isin:string;pe:number}[]=[];
  for(const isin of [...peerIds].slice(0,5)){
    try{
      const ratios=await requestData('/v2/fundamentals/'+isin+'/key-ratios','peer-ratios');
      const pe=Array.isArray(ratios)?numeric(ratios.find(r=>r?.name==='P/E')?.company_value):null;
      if(pe&&pe>0) peers.push({isin,pe});
    }catch(error){if(error instanceof TokenError) throw error;}
  }
  const from=String(+day.slice(0,4)-7)+'-01-01';
  const id=encodeURIComponent(listing.exchange+'_EQ|'+listing.isin);
  const monthly=await requestData('/v3/historical-candle/'+id+'/months/1/'+day+'/'+from,'candles')
    .catch(error=>{if(error instanceof TokenError) throw error; return null;});
  const data=metrics(parts,day,{peers,monthly});
  if(data.valuation&&(!data.technical.support || data.technical.sessions<200))
    data.model.reasons.push('Insufficient recent price history for technical confirmation.');
  if(missing.length) data.warnings.push('Upstox unavailable for '+missing.join(', ')+'.');
  const nse=listing.exchange==='NSE'?listing:master('NSE')
    .then(rows=>rows.find(r=>r.isin===listing.isin)).catch(()=>undefined);
  const match=await nse;
  const holdings=match?await db.from('investor_portfolios')
    .select('symbol,investor_id,holding_pct,change_status,source_url,quarter_label,investor_profiles(investor_name,sync_quarter_label)')
    .eq('user_id',owner).eq('symbol',match.symbol)
    .order('disclosed_at',{ascending:false,nullsFirst:false}).order('created_at',{ascending:false}):null;
  if(!holdings||holdings.error) data.warnings.push('Smart Money lookup unavailable.');
  const disclosures=match?investors({...match,company_name:match.name},{},(holdings?.data||[]) as unknown as Disclosure[])
    .map(d=>({name:d.investor_profiles!.investor_name,percent:d.holding_pct,quarter:d.quarter_label,
      change:d.change_status,url:d.source_url})):[];

  const [timings,holidays,prices]=await Promise.all([requestData('/v2/market/timings/'+day,'timings'),
    requestData('/v2/market/holidays','holidays'),upstox.quotes([listing])]);
  const hours=tradingSessions(day,timings,holidays);
  const quote=prices.get(ticker(listing));
  if(!quote||indiaToday()!==day||!validTrade(listing,quote,hours))
    throw Error('UPSTREAM: No fresh, verified Upstox trade. Retry after the next trade.');
  return {quote,listing,hours,data:{...data,disclosures,isin:listing.isin,trade:quote.provider_at,checked:day}};
}
