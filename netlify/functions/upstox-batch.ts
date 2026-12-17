import type { Handler } from '@netlify/functions';
import { verifyAuthorizedUser, supabaseAdmin, getErrorStatusCode } from './_shared/authGuard';
import { checkRateLimit } from './_shared/rateLimiter';
import { master } from './_shared/upstox';
import { parseList, resolveList } from '../../src/lib/finder/batch';

const reply=(statusCode:number,data:unknown)=>({
  statusCode,body:JSON.stringify(data),headers:{'Content-Type':'application/json','Cache-Control':'no-store'},
});

export const handler:Handler=async event=>{
  if (event.httpMethod!=='POST') return reply(405,{error:'POST required'});
  try {
    const {id}=await verifyAuthorizedUser(event);
    if (!await checkRateLimit('batch:'+id,12)) return reply(429,{error:'Wait a minute and try again.'});
    let body, entries;
    try {
      body=JSON.parse(event.body||'{}');
      entries=parseList(body?.raw,body?.venue);
    } catch { return reply(400,{error:'Provide 1–50 valid symbols and an NSE or BSE exchange.'}); }
    const venues=[...new Set(entries.map(e=>e.exchange))];
    const preview=resolveList(entries,(await Promise.all(venues.map(master))).flat());
    const ready=Boolean(process.env.UPSTOX_ANALYTICS_TOKEN?.trim());
    if (!body.confirm) return reply(200,{...preview,ready});
    if (!ready) return reply(503,{error:'Set UPSTOX_ANALYTICS_TOKEN in the backend and restart.'});
    if (!preview.accepted.length || body.confirm!==JSON.stringify(preview.accepted))
      return reply(409,{error:'The instrument directory changed. Validate the list again.'});
    if (typeof body.name!=='string'|| !body.name.trim() || body.name.length>90 || ![10,20].includes(body.target))
      return reply(400,{error:'Enter a batch name and select 10 or 20.'});
    const {data,error}=await supabaseAdmin.from('finder_batches')
      .insert({user_id:id,name:body.name.trim(),target:body.target,symbols:preview.accepted}).select('id').single();
    if (error) return reply(500,{error:'Could not save the batch. Check migration 011.'});
    return reply(201,{id:data.id});
  } catch(e) {
    return reply(getErrorStatusCode(e),{error:'Cannot validate the list. Check owner access and Upstox directory availability.'});
  }
};
