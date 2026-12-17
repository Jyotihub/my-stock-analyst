import { valuationModel, type Inputs } from './valuation';
﻿import { growth } from '../../../src/lib/finder/batch';
import { age } from '../../../src/lib/finder/input';
import { date, numeric, series, summarise, type Parts } from './upstox';

function ema(values:number[],period:number){
  if(values.length<period) return [];
  const out=[values.slice(0,period).reduce((a,b)=>a+b,0)/period];
  for(const value of values.slice(period)){
    const last=out[out.length-1];
    out.push(last+(value-last)*2/(period+1));
  }
  return out;
}

export function indicators(prices:unknown,day:string){
  const byDay=new Map<string,number>();
  const rows=(prices as {candles?:unknown})?.candles;
  if(Array.isArray(rows)) for(const row of rows){
    if(!Array.isArray(row)||typeof row[0]!=='string') continue;
    const d=row[0].slice(0,10),close=numeric(row[4]);
    if(/^\d{4}-\d\d-\d\d$/.test(d)&&d<=day&&age(d,day)<=365&&close!==null&&close>0) byDay.set(d,close);
  }
  const days=[...byDay.keys()].sort();
  const values=days.map(d=>byDay.get(d)!);
  const sma=(n:number)=>values.length<n?null:values.slice(-n).reduce((a,b)=>a+b,0)/n;
  let gain=0,loss=0;
  for(let i=1;i<values.length;i++){
    const diff=values[i]-values[i-1];
    gain=(i<=14?gain:gain*13/14)+Math.max(diff,0)/14;
    loss=(i<=14?loss:loss*13/14)+Math.max(-diff,0)/14;
  }
  const fast=ema(values,12),slow=ema(values,26);
  const line=slow.map((v,i)=>fast[i+14]-v);
  const lows=values.slice(-60).sort((a,b)=>a-b);
  const support=lows.length===60&&age(days.at(-1)!,day)<=7?[lows[0],lows[5]]:null;
  return {support,through:days.at(-1),sessions:days.length,sma50:sma(50),sma200:sma(200),
    rsi14:values.length<15||gain+loss===0?null:100*gain/(gain+loss),
    macd:line.at(-1)??null,signal:ema(line,9).at(-1)??null};
}

function annual(value:unknown){
  const data=value as {type:string;time_period:string;units_in:string;full_statement:unknown;history?:unknown[]};
  return data?.type==='consolidated'&&data.time_period==='yearly'&&data.units_in==='crore'?data:undefined;
}
const rounded=(value:number)=>Math.round(value*100)/100;
export function metrics(parts:Parts,day:string,inputs:Inputs={}){
  const snapshot=summarise(parts,day);
  const {years,sectorPE,warnings}=snapshot;
  const balance=annual(parts.balance);
  const equity=new Map<string,number>();
  if(Array.isArray(balance?.history)) for(const item of balance.history){
    const row=item as Record<string,unknown>;
    const a=numeric(row?.total_asset),l=numeric(row?.total_liability);
    if(a!==null&&l!==null&&a>l&&l>=0) equity.set(date(row.period),a-l);
  }
  const field=(data:unknown,name:string)=>series(annual(data)?.full_statement,name,day);
  const debt=field(parts.balance,'Total Debt');
  const borrowing=field(parts.cash,'Net Borrowings');
  const capex=field(parts.cash,'Capital Expenditure');
  const ebit=field(parts.annual,'EBIT');
  const history=years.map((y,i)=>{
    const prior=years[i+1];
    const previous=prior&&prior.period.slice(5,7)===y.period.slice(5,7)&&+prior.period.slice(0,4)===+y.period.slice(0,4)-1?prior:null;
    const eq=equity.get(y.period),prev=previous&&equity.get(previous.period);
    const borrowings=debt.get(y.period),spend=capex.get(y.period);
    const capital=(r:typeof y)=>r.assets!==null&&r.currentLiabilities!==null?r.assets-r.currentLiabilities:0;
    const earnings=ebit.get(y.period);
    return {...y,netBorrowing:borrowing.get(y.period)??null,equity:eq??null,roe:eq&&prev&&y.profit!==null?200*y.profit/(eq+prev):null,
      roce:previous&&earnings!==undefined&&capital(y)>0&&capital(previous)>0?200*earnings/(capital(y)+capital(previous)):null,
      debtEquity:eq&&borrowings!==undefined&&borrowings>=0?borrowings/eq:null,
      fcf:y.cfo!==null&&spend!==undefined?y.cfo-Math.abs(spend):null};
  });
  const latest=history[0],old=history.at(-1);
  const span=latest&&old&&latest.period.slice(5,7)===old.period.slice(5,7)?+latest.period.slice(0,4)-+old.period.slice(0,4):0;
  const salesCagr=span>0&&span<=5?growth(old!.sales,latest.sales,span):null;
  const profitCagr=span>0&&span<=5?growth(old!.profit,latest.profit,span):null;
  const technical=indicators(parts.prices,day);
  const recent=latest&&age(latest.period,day)<=550;
  const adjusted=Array.isArray(parts.actions)&&parts.actions.some(action=>{
    if(!/split|bonus|rights/i.test(String(action?.name))) return false;
    const ex=String(action.expiry_date||'');
    return !/^\d{4}-\d{2}-\d{2}$/.test(ex)||!latest||ex>=(history.at(-1)?.period||latest.period);
  });
  if(!adjusted) {
    const warning=warnings.findIndex(w=>w.startsWith('Trend points withheld'));
    if(warning>=0) warnings.splice(warning,1);
  }
  const model=valuationModel(history,sectorPE,{...inputs,financial:/bank|finance|financial|insurance/i.test(snapshot.sector)},
    !!recent&&Array.isArray(parts.actions)&&!adjusted);
  const valuation=model.valuation;
  if(!recent) warnings.push('Latest annual figures unavailable or over 550 days old.');
  if(history.length<5) warnings.push('Fewer than five annual statements available.');
  warnings.push(...model.reasons);
  const freshCandles=technical.through && age(technical.through,day)<=7;
  if(!freshCandles || technical.sessions<200) warnings.push('Daily history is incomplete or over seven days old.');
  if(latest?.fcf==null || latest.debtEquity==null) warnings.push('Missing capex or total debt. Unavailable ratios are left blank.');
  return {model,history,span,salesCagr,profitCagr,technical,valuation,sectorPE,sector:snapshot.sector,
    profile:snapshot.profile,reportedROE:snapshot.roe,reportedROCE:snapshot.roce,quarterly:snapshot.quarterly,
    holders:snapshot.holders,actions:snapshot.actions,warnings,
    coverage:[history.length>=5,!!recent,salesCagr!==null&&profitCagr!==null,latest?.cfo!=null,
      latest?.debtEquity!=null&&latest.fcf!=null,(latest?.roe??snapshot.roe)!=null&&(latest?.roce??snapshot.roce)!=null,
      !!freshCandles&&technical.sessions>=200,!!valuation].filter(Boolean).length*10};
}
