import type { collectEvidence } from '../../netlify/functions/_shared/researchEvidence';

type Evidence=Awaited<ReturnType<typeof collectEvidence>>['data'] & {domains:number;exchangeLinks:number};
const number=(v:number|null|undefined)=>v==null?'—':v.toLocaleString('en-IN',{maximumFractionDigits:2});
const percent=(v:number|null|undefined)=>v==null?'—':number(v)+'%';

export function ResearchEvidence({data:d}:{data:Evidence}){
  const t=d.technical;
  const latest=d.history[0];
  const cards=[
    ['Sales CAGR',percent(d.salesCagr)],['Profit CAGR',percent(d.profitCagr)],
    ['ROE',percent(latest?.roe??d.reportedROE)],['ROCE',percent(latest?.roce??d.reportedROCE)],
    ['Debt / equity',number(latest?.debtEquity)],['Free cash flow (₹ Cr)',number(latest?.fcf)],
    ['50 DMA',number(t.sma50)],['200 DMA',number(t.sma200)],['RSI (14)',number(t.rsi14)],
    ['MACD / signal',number(t.macd)+' / '+number(t.signal)]
  ];
  return <section className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4 text-xs">
    <div className="flex flex-wrap justify-between gap-3">
      <div><h3 className="font-bold text-base">Upstox financials & technicals</h3>
        <p className="text-slate-400">{d.isin} · {d.sector} · Checked {d.checked}</p></div>
      <div className="text-right"><strong className="text-sky-300 text-base">{d.coverage}/100 data coverage</strong>
        <p className="text-slate-400">{d.domains} web domains · {t.sessions} sessions through {t.through||'—'}</p></div>
    </div>
    {d.warnings.length>0&&<ul className="list-disc pl-5 text-amber-300">{d.warnings.map(w=><li key={w}>{w}</li>)}</ul>}
    <div className="grid grid-cols-2 gap-2 md:grid-cols-5">{cards.map(([label,value])=>
      <div key={label} className="rounded-lg bg-slate-950 p-3"><p className="text-slate-400">{label}</p>
        <strong className="text-sm tabular-nums">{value}</strong></div>)}</div>
    <p className="text-slate-400">Growth period {d.span} years · ROE {latest?.roe!=null?'calculated':'from Upstox ratios'} · ROCE {latest?.roce!=null?'calculated':'from Upstox ratios'} · MACD 12/26/9</p>
    <div className="overflow-x-auto">
      <table className="w-full text-right whitespace-nowrap tabular-nums">
        <caption className="text-left mb-2 font-semibold">Consolidated financials · ₹ crore except diluted EPS</caption>
        <thead className="text-slate-400"><tr>{['Year end','Sales','Op. profit','Net profit','EPS ₹','Assets','Equity','Operating cash','Free cash'].map(x=><th className="p-2" key={x}>{x}</th>)}</tr></thead>
        <tbody>{d.history.map(y=><tr key={y.period} className="border-t border-slate-800"><td className="p-2">{y.period}</td>
          {[y.sales,y.operating,y.profit,y.eps,y.assets,y.equity,y.cfo,y.fcf].map((v,i)=><td className="p-2" key={i}>{number(v)}</td>)}</tr>)}</tbody>
      </table>
    </div>
    {d.model&&<div className="space-y-2">
      <h4 className="font-semibold">Valuation confidence · {d.model.confidence} · {d.model.weight}% of weight available</h4>
      <p>Recent support {t.support?'₹'+number(t.support[0])+' – ₹'+number(t.support[1]):'unavailable'} · Lowest six closes of the last 60 sessions. A break of more than 5% below this range or 25% below the 200 DMA pauses entry signals.</p>
      <details className="rounded-lg bg-slate-950 p-3">
        <summary className="cursor-pointer text-sky-300 font-semibold">Why this valuation?</summary>
        <p className="mt-3">Normalized diluted EPS ₹{number(d.model.eps)} · Lower of latest EPS and three-year median.</p>
        {d.model.methods.map(m=><div key={m.name} className="mt-3 border-t border-slate-800 pt-2">
          <strong>{m.name} · {m.weight}% · {m.value==null?'Unavailable':'₹'+number(m.value)}</strong>
          <p className="text-slate-400">{m.detail}</p>
        </div>)}
        <p className="mt-3">Available weights are rescaled to 100%. At least three estimates and 50% weight are required. Bear and bull cases vary the base by ±20%. Preferred and strong ranges use 80–90% and 65–80% of base, subject to review. These assumptions are illustrative.</p>
      </details>
    </div>}
    <div><h4 className="font-semibold mb-1">Smart Money · reported holdings</h4>
      {d.disclosures.length?d.disclosures.map(h=><a key={h.name} className="block text-sky-300 underline" href={h.url||undefined} target="_blank" rel="noreferrer">{h.name} · {h.percent}% · {h.quarter} · {h.change} ↗</a>):
        <p className="text-slate-400">No matching sourced disclosure saved. Refresh Smart Money to check for updates.</p>}</div>
    <details className="text-slate-400 leading-relaxed"><summary className="cursor-pointer">How the data coverage score works</summary>
      Ten points each for a fresh trade, five annual periods, latest year within 550 days, both growth rates, operating cash flow, debt/equity and free cash flow, both return ratios, 200 recent candles, and valuation inputs. Five points each for multiple web domains and an exchange link. This score measures completeness only.</details>
  </section>;
}
