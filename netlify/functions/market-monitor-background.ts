import { timingSafeEqual, randomUUID } from 'node:crypto';
import type {Handler} from '@netlify/functions';
import {supabaseAdmin as db} from './_shared/authGuard';
import {upstox, ticker, requestData, TokenError} from './_shared/upstoxMarket';
import {indiaToday} from '../../src/lib/finder/input';
import {openSession, signal, tradingSessions, type Watch} from './_shared/marketSignals';
import {researchForOwner} from './_shared/aiResearchHandler';

async function notify(owner:string,key:string,message:string,symbol?:string,review=false){
  const saved=await db.from('notifications').insert({user_id:owner,market_event:key,
    alert_type:symbol&&!review?'PRICE_TARGET':'FUNDAMENTAL_ALERT',symbol,
    title:review?'Valuation review required':symbol?'Watchlist entry threshold':'Market monitor',severity:symbol&&!review?'INFO':'WARNING',message});
  if(saved.error?.code==='23505') return false;
  if(saved.error) throw Error('Notification storage failed');
  const token=process.env.TELEGRAM_BOT_TOKEN,chat_id=process.env.TELEGRAM_OWNER_CHAT_ID;
  if(token && chat_id){
    const response=await fetch('https://api.telegram.org/bot'+token+'/sendMessage',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id,text:message}),
      redirect:'error',signal:AbortSignal.timeout(5000)
    }).catch(()=>null);
    if(!response?.ok) await db.from('market_usage').insert({endpoint:'telegram',status:response?.status||0});
  }
  return true;
}

export async function monitor(owner:string){
  const match=await db.rpc('matches_portal_owner',{p_id:owner});
  if(match.error || !match.data) throw Error('Owner mismatch');
  const lease=randomUUID(),now=Date.now();
  const lock=await db.from('market_monitor').update({lease,until_at:new Date(now+905000).toISOString(),health:'running'})
    .eq('id',true).or('until_at.is.null,until_at.lt.'+new Date(now).toISOString()).select().maybeSingle();
  if(lock.error) throw Error('Lease unavailable');
  if(!lock.data) return;
  let health='failed',expected=0,received=0;
  const day=indiaToday();
  try{
    if(now%86400000<3600000)
      await db.from('market_usage').delete().lt('called_at',new Date(now-30*86400000).toISOString());
    const expiry=Date.parse(process.env.UPSTOX_TOKEN_EXPIRES_AT||'');
    if(!Number.isFinite(expiry) || expiry-now<=14*86400000)
      await notify(owner,'expiry:'+day,!Number.isFinite(expiry)?'Set the Upstox token expiry date.':
        'Renew the Upstox Analytics Token. Expiry '+new Date(expiry).toISOString());
    if(expiry<=now) throw new TokenError();
    const sessions=tradingSessions(day,await requestData('/v2/market/timings/'+day,'timings'),
      await requestData('/v2/market/holidays','holidays'));
    if(!sessions.some(s=>['NSE','BSE'].includes(s?.exchange)&&openSession(s,s.exchange,Date.now()))){
      health='closed'; return;
    }
    const targets=await db.rpc('market_targets',{owner_id:owner});
    if(targets.error) throw Error('Targets unavailable');
    const active=(targets.data as Watch[]).filter(w=>sessions.some(s=>openSession(s,w.exchange,Date.now())));
    expected=active.length;
    const quotes=await upstox.quotes(active);
    const research:Watch[]=[];
    for(const w of active){
      const q=quotes.get(ticker(w));
      if(!q) continue;
      if(q.is_realtime) received++;
      const event=signal(w,q,sessions);
      if(!event) continue;
      const review=event.zone==='valuation review';
      const fresh=await notify(owner,day+':'+ticker(w)+':'+event.zone.split(' ')[1],
        review?ticker(w)+' at INR '+q.cmp+' breached a valuation or support floor. Entry alerts paused. Review earnings and corporate actions.':
          ticker(w)+' at INR '+q.cmp+' reached the '+event.zone+' threshold. Trade '+q.provider_at,w.symbol,review);
      if(fresh && event.significant) research.push(w);
    }
    health=received===expected?'ok':'partial';
    for(const w of research){
      if(process.env.MARKET_AI_ENABLED!=='true') break;
      const result=await researchForOwner({id:owner},w);
      if(result.statusCode!==200) health='research failed';
    }
  }catch(e){
    if(e instanceof TokenError){
      health='token rejected';
      await notify(owner,'token:'+day,'Upstox access unavailable. Check Analytics Token expiry, revocation and permissions.');
    }
  }finally{
    const saved=await db.from('market_monitor').update({health,expected,received,checked_at:new Date().toISOString(),
      until_at:null,lease:null}).eq('lease',lease);
    if(saved.error) throw Error('Monitor health unavailable');
  }
}
export const handler:Handler=async event=>{
  const secret=process.env.MARKET_MONITOR_SECRET;
  const expected=Buffer.from('Bearer '+secret);
  const actual=Buffer.from(event.headers.authorization||'');
  if(event.httpMethod!=='POST'||!secret||secret.length<32||expected.length!==actual.length||!timingSafeEqual(expected,actual))
    return {statusCode:403,body:''};
  await monitor(process.env.AUTHORIZED_OWNER_UUID||'');
  return {statusCode:200,body:''};
};
