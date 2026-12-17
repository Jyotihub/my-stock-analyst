import {age} from '../../../src/lib/finder/input';
import {numeric} from './upstox';

type Financial={period:string;eps:number|null;profit:number|null;cfo:number|null;fcf:number|null;
  equity:number|null;debtEquity:number|null;netBorrowing:number|null};
export type Inputs={peers?:{isin:string;pe:number}[];monthly?:unknown;financial?:boolean};
const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>0;
const round=(n:number)=>Math.round(n*100)/100;
function median(values:number[]){
  const sorted=[...values].sort((a,b)=>a-b),mid=Math.floor(values.length/2);
  return (sorted[mid]+sorted[Math.floor((values.length-1)/2)])/2;
}

export function valuationModel(history:Financial[],sectorPE:number|null,inputs:Inputs,comparable:boolean){
  const latest=history[0];
  const years=history.slice(0,3);
  const continuous=years.length===3 && years.every((y,i)=>positive(y.eps)&&positive(y.profit)&&
    y.period.slice(5,7)===latest.period.slice(5,7)&&+latest.period.slice(0,4)-+y.period.slice(0,4)===i);
  const eps=continuous&&comparable?Math.min(latest.eps!,median(years.map(y=>y.eps!))):null;
  const methods:{name:string;weight:number;value:number|null;detail:string}[]=[];
  function add(name:string,weight:number,value:number|null,detail:string){
    methods.push({name,weight,value:positive(value)&&value>=0.1&&value<1e11?round(value):null,detail});
  }
  // Monthly closes sampled after fiscal year end are proxies, not publication-date P/Es.
  const monthly=(inputs.monthly as {candles?:unknown})?.candles;
  const samples:number[]=[];
  if(eps&&Array.isArray(monthly)) for(const y of history.slice(1)){
    if(!positive(y.eps)) continue;
    const bar=monthly.filter(b=>Array.isArray(b)&&typeof b[0]==='string'&&positive(numeric(b[4]))&&
      age(y.period,b[0].slice(0,10))>=120&&age(y.period,b[0].slice(0,10))<=165)
      .sort((a,b)=>a[0].localeCompare(b[0]))[0];
    if(bar) samples.push(numeric(bar[4])!/y.eps);
  }
  add('Historical P/E proxy',25,eps&&samples.length>=3?eps*median(samples):null,
    'Normalized EPS × median of '+samples.length+' prior annual multiples (monthly close 120–165 days after year end).');
  const cash=eps&&!inputs.financial&&years.every(y=>y.fcf!=null&&y.netBorrowing!=null)?
    years.map(y=>(y.fcf!+y.netBorrowing!)*y.eps!/y.profit!):[];
  const fcfe=cash.length&&cash.every(positive)?median(cash):null;
  add('Discounted equity cash flow',25,fcfe?fcfe*1.03/(0.13-0.03):null,
    'Median annual (operating cash − capex + net borrowing) per implied diluted share × 1.03 / (13% − 3%). Requires three positive years.');
  const growth=eps?Math.max(-0.15,Math.min(0.15,Math.sqrt(latest.eps!/years[2].eps!)-1)):null;
  add('Earnings growth',20,eps&&growth!==null?eps*((1+growth)/1.13)**5*15:null,
    'Five-year EPS projection at '+(growth===null?'unavailable':round(growth*100)+'%')+' annual growth (two-year CAGR capped at ±15%), exit P/E 15, discounted at 13%.');
  add('Sector P/E',15,eps&&positive(sectorPE)?eps*sectorPE:null,'Normalized EPS × sector P/E '+(sectorPE??'unavailable')+'.');
  const peers=inputs.peers?.filter(p=>positive(p.pe))||[];
  add('Peer P/E',15,eps&&peers.length>=3?eps*median(peers.map(p=>p.pe)):null,
    'Normalized EPS × median competitor P/E. Minimum three. '+peers.map(p=>p.isin+' '+p.pe).join(', '));
  const used=methods.filter(m=>m.value!==null);
  const weight=used.reduce((sum,m)=>sum+m.weight,0);
  const base=weight?round(used.reduce((sum,m)=>sum+m.weight*m.value!,0)/weight):null;
  const reasons:string[]=[];
  if(!eps) reasons.push('Three comparable profitable years, positive diluted EPS and corporate action checks are required.');
  if(used.length<3||weight<50) reasons.push('Fewer than three models or less than 50% of model weight available.');
  const values=used.map(m=>m.value!);
  if(values.length>=2&&Math.max(...values)>2*Math.min(...values)) reasons.push('Highest estimate exceeds twice the lowest.');
  if(latest?.eps!=null&&eps&&latest.eps>eps*1.75) reasons.push('Recent EPS exceeds normalized earnings by over 75%.');
  if(!inputs.financial&&latest){
    if(latest.cfo!=null&&latest.cfo<=0) reasons.push('Operating cash flow is nonpositive.');
    if(latest.debtEquity!=null&&latest.debtEquity>2) reasons.push('Debt exceeds twice equity.');
    if(years.filter(y=>y.fcf!=null&&y.fcf<0).length>=2) reasons.push('Negative free cash flow in multiple years.');
  }
  if(latest?.profit!=null&&years[1]?.profit!=null&&latest.profit<years[1].profit*0.7)
    reasons.push('Annual profit fell more than 30%.');
  const valuation=base&&used.length>=3&&weight>=50?{base,bear:round(base*0.8),bull:round(base*1.2),
    preferred:[round(base*0.8),round(base*0.9)],strong:[round(base*0.65),round(base*0.8)]}:null;
  return {methods,weight,eps,reasons,valuation,confidence:reasons.length?'Low':weight>=75?'High':'Moderate'};
}
