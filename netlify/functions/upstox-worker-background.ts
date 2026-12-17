import type { Handler } from '@netlify/functions';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin, verifyAuthorizedUser } from './_shared/authGuard';
import { checkRateLimit } from './_shared/rateLimiter';
import { analyseListing, ProviderPause } from './_shared/upstox';
import type { Batch, Snapshot } from '../../src/lib/finder/batch';
import { indiaToday } from '../../src/lib/finder/input';

const done={statusCode:200,body:''};
export const handler:Handler=async event=>{
  if (event.httpMethod!=='POST') return done;
  const worker=randomUUID();
  let userId='', batchId='';
  const update=async (changes:Record<string,unknown>)=>{
    const {data,error}=await supabaseAdmin.from('finder_batches').update({...changes,updated_at:new Date().toISOString()})
      .eq('user_id',userId).eq('id',batchId).eq('worker',worker).select('id').maybeSingle();
    return !error && !!data;
  };
  try {
    userId=(await verifyAuthorizedUser(event)).id;
    if (!await checkRateLimit('batch-worker:'+userId,6)) return done;
    const body=JSON.parse(event.body||'{}');
    if (typeof body?.id!=='string'|| !/^[a-f0-9-]{36}$/i.test(body.id)) return done;
    batchId=body.id;
    const {data:claimed,error}=await supabaseAdmin.rpc('claim_finder_batch',{
      p_batch:batchId,p_user:userId,p_worker:worker,p_retry:body.retry===true,
    });
    if (error || claimed!==true) return done;
    const token=process.env.UPSTOX_ANALYTICS_TOKEN?.trim();
    if (!token) throw new ProviderPause('Missing Upstox Analytics Token.');
    const {data,error:readError}=await supabaseAdmin.from('finder_batches').select('symbols,results')
      .eq('user_id',userId).eq('id',batchId).eq('worker',worker).single();
    if (readError) throw Error();
    const {symbols,results}=data as Pick<Batch,'symbols'|'results'>;
    // Only reuse matching ISIN, venue and date. Never substitute an NSE price for BSE.
    const previous=await supabaseAdmin.from('finder_batches').select('symbols,results')
      .eq('user_id',userId).neq('id',batchId).eq('status','completed')
      .gte('updated_at',new Date(Date.now()-86400000).toISOString()).order('updated_at',{ascending:false}).limit(5);
    const cache=new Map<string,Snapshot>();
    for (const b of (previous.data||[]) as Batch[]) {
      for (const s of b.symbols) {
        const r=b.results[s.isin], key=s.exchange+s.isin;
        if (r && !('error' in r) && !r.warnings.length && r.checked===indiaToday() && !cache.has(key)) cache.set(key,r);
      }
    }
    const start=Date.now();
    for (const listing of symbols) {
      if (results[listing.isin]) continue;
      if (Date.now()-start>12*60_000) throw new ProviderPause('Time window reached. Resume remaining companies.');
      const cached=cache.get(listing.exchange+listing.isin);
      if (!cached && !await checkRateLimit('upstox:'+userId,150,1800000))
        throw new ProviderPause('Local request budget reached. Resume in 30 minutes.');
      try {
        results[listing.isin]=cached || await analyseListing(listing,token);
      } catch(e) {
        if (e instanceof ProviderPause) throw e;
        results[listing.isin]={error:'No usable statements or candles. Check coverage and retry.'};
      }
      if (!await update({results,processed:Object.keys(results).length})) return done;
    }
    await update({status:'completed',worker:null});
  } catch(e) {
    if (batchId && userId) await update({status:'paused',worker:null,
      message:e instanceof ProviderPause ? e.message : 'Processing interrupted. Resume to keep completed companies.'});
  }
  return done;
};
