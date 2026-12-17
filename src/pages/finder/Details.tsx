import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { scenario, weights, type Candidate, type Strategy } from '../../lib/finder/screen';
import type { Report } from '../../lib/finder/store';
import { formatINR } from '../../lib/portfolioMath';

export function number(value:number, suffix='') {
  return Number.isFinite(value) ? value.toLocaleString('en-IN',{maximumFractionDigits:2})+suffix : '—';
}
const labels = {
  sales:'Sales CAGR %',eps:'EPS CAGR %',profit:'Profit CAGR %',roce:'Median ROCE %',roe:'Median ROE %',
  incremental:'Incremental EBIT / capital %',margin:'EBIT margin %',debt:'Debt / equity',coverage:'Interest cover',
  cash:'Cumulative CFO / PAT',fcf:'Cumulative FCF ₹ Cr',fcfYield:'Avg FCF yield %',pe:'Annual P/E',quarterly:'Quarterly sales YoY %',
  liquidity:'Median traded ₹ Cr',relative:'60-session excess return pp',trend:'200-session SMA ₹',receivableChange:'Δ receivable days',pledge:'Pledge %',
};

export function Scenarios({eps,price}:{eps:number;price:number}) {
  const [years,setYears] = useState(7);
  const [rate,setRate] = useState(15);
  const [pe,setPE] = useState(20);
  if (!(eps>0 && price>0)) return <p>Scenarios need positive annual EPS and price.</p>;
  const reverse = scenario(eps,price,years,rate,pe);
  return <div className="space-y-3">
    <h4>Scenario calculator</h4>
    <div className="flex flex-wrap gap-4">
      <label>Years<select value={years} onChange={e=>setYears(+e.target.value)}>{[3,5,7,10].map(n=><option key={n}>{n}</option>)}</select></label>
      <label>Base EPS growth {rate}%<input type="range" min="0" max="40" value={rate} onChange={e=>setRate(+e.target.value)}/></label>
      <label>Base exit P/E {pe}×<input type="range" min="5" max="60" value={pe} onChange={e=>setPE(+e.target.value)}/></label>
    </div>
    <div className="overflow-x-auto"><table>
      <thead><tr>{['Case','EPS growth','Exit P/E','Implied price','Multiple','CAGR'].map(v=><th key={v}>{v}</th>)}</tr></thead>
      <tbody>{['Stress','Bear','Base','Bull'].map((name,i)=>{
        const g = [-10,rate-10,rate,rate+10][i];
        const exit = [0.5,0.75,1,1.25][i]*pe;
        const s = scenario(eps,price,years,g,exit);
        return <tr key={name}><td>{name}</td><td>{g}%</td><td>{exit}×</td><td>{formatINR(s.target)}</td>
          <td>{number(s.multiple,'×')}</td><td>{number(s.cagr,'%')}</td></tr>;
      })}</tbody>
    </table></div>
    <p>At {pe}× exit P/E, a 10× price requires {number(reverse.requiredFor10x,'%')} annual EPS growth over {years} years. Illustrations use the last annual EPS and exclude dividends, fees and taxes.</p>
  </div>;
}

export function Findings({report}:{report:Report}) {
  return <div className="space-y-3">
    <p>AI interpretation from {report.generated.slice(0,10)}. Only topics with matching source links are shown. Verify each claim.</p>
    {report.findings.map(f=><div key={f.topic}><strong>{f.topic}</strong><p>{f.text}</p>
      <a href={f.url} target="_blank" rel="noreferrer">{new URL(f.url).hostname} · {f.published.slice(0,10)} ↗</a>
    </div>)}
  </div>;
}

export function Research({isin,strategy,request,refresh,publicOnly=false}:{publicOnly?:boolean;isin:string;strategy:Strategy;request:RequestReport;refresh:()=>void}) {
  const [report,setReport] = useState<Report>();
  const [note,setNote] = useState('');
  const [busy,setBusy] = useState(false);
  async function run() {
    setBusy(true);
    setNote('');
    try {
      let response = await request(isin,strategy,false);
      if (response.needsConfirmation) {
        if (!window.confirm(publicOnly ? 'Use one targeted report attempt for public research on your ticker and exchange? One Tavily search and up to one Gemini call. No Upstox financial data is sent.' : 'No matching report. Reserve one monthly attempt? This sends the company, public financial metrics and flags for one Tavily advanced search (2 credits) and up to one Gemini request. Provider charges may apply even on failure.')) return;
        response = await request(isin,strategy,true);
      }
      setReport(response.report);
      setNote(response.cached ? 'Reused the saved report. No provider calls.' : 'Saved a new report.');
    } catch(e) { setNote((e as Error).message); }
    finally { setBusy(false); refresh(); }
  }
  return <div className="space-y-2">
    <button className="secondary" disabled={busy} onClick={run}>{busy?'Checking research…':'Check cached report / request research'}</button>
    <p role="status">{note}</p>
    {report && <Findings report={report}/>}
  </div>;
}

export type RequestReport = (isin:string,strategy:Strategy,confirm:boolean)=>Promise<{report?:Report;needsConfirmation?:boolean;cached?:boolean}>;

export function Details({c,strategy,request,refresh}:{c:Candidate;strategy:Strategy;request?:RequestReport;refresh:()=>void}) {
  return <div className="space-y-5 border-t border-slate-800 p-4">
    <div>
      {[...c.reasons,...c.missing].map(reason=><p key={reason} className="text-amber-300">{reason}</p>)}
      {c.flags.map(f=><p key={f}>• {f}</p>)}
      {c.review && <p>Owner review · {c.review.period} · {c.review.payload.notes}</p>}
    </div>
    <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
      <div className="space-y-2">
        <h4>Score breakdown</h4>
        {Object.entries(weights).map(([label,max])=>{
          const points = c.scorecard[label as keyof typeof weights];
          return <div key={label}><div className="flex justify-between"><span>{label}</span><span>{points}/{max}</span></div>
            <div className="mt-1 h-1 rounded bg-slate-800"><div className="h-full rounded bg-emerald-400" style={{width:100*points/max+'%'}}/></div>
          </div>;
        })}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        {Object.entries(labels).map(([k,title])=><div className="rounded bg-slate-950/60 p-2" key={k}>
          <span className="text-slate-400">{title}</span><div className="font-semibold">{number(c.metrics[k as keyof typeof labels])}</div>
        </div>)}
      </div>
    </div>
    <details><summary>Statements and evidence</summary>
      <div className="mt-2 overflow-x-auto"><table>
        <thead><tr>{['Type','Period','Published','Sales ₹ Cr','PAT ₹ Cr','EPS ₹','CFO ₹ Cr','Source'].map(v=><th key={v}>{v}</th>)}</tr></thead>
        <tbody>{[...c.annual,...c.quarters,c.quote,c.review].map(r=>r && <tr key={r.kind+r.period}><td>{r.kind}</td>
          <td>{r.period}</td><td>{r.published}</td>{['sales','pat','eps','cfo'].map(k=><td key={k}>{r.payload[k]??'—'}</td>)}
          <td>{new URL(r.payload.source).hostname.endsWith('.invalid')?'Example':<a href={r.payload.source} target="_blank" rel="noreferrer">Open <ExternalLink className="inline" size={12}/></a>}</td></tr>)}</tbody>
      </table></div>
    </details>
    <Scenarios price={c.price} eps={Number(c.last?.payload.eps)}/>
    {request && <Research isin={c.isin} strategy={strategy} request={request} refresh={refresh}/>}
  </div>;
}
