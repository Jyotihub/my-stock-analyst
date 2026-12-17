import type { Config } from '@netlify/functions';

export const config:Config={schedule:'* * * * *'};
export default async function schedule(){
  const minutes=Number(process.env.MARKET_REFRESH_MINUTES || 5);
  const secret=process.env.MARKET_MONITOR_SECRET;
  if(!secret) return;
  if(secret.length<32 || !Number.isInteger(minutes) || minutes<1 || minutes>60) throw Error('Invalid monitor configuration');
  if(Math.floor(Date.now()/60000)%minutes) return;
  const url=new URL('/.netlify/functions/market-monitor-background',process.env.URL);
  if(url.protocol!=='https:') throw Error('Invalid site URL');
  const response=await fetch(url,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+secret},
    signal:AbortSignal.timeout(10000)});
  if(response.status!==202) throw Error('Monitor dispatch failed');
}
