import { useState } from 'react';
import { batchWeights, finalists, ranking, type Batch } from '../../lib/finder/batch';
import { number, Research, Scenarios, type RequestReport } from './Details';
import { indiaToday } from '../../lib/finder/input';

const fmt=(x:number|null|undefined,suffix='')=>x==null?'—':number(x,suffix);
const pct=(x:number|null|undefined)=>fmt(x,'%');

function download(batch:Batch) {
  const picks=finalists(batch).map(r=>r.listing.isin);
  const lines=[['Batch','Rank','Exchange','Symbol','ISIN','Strategy','Status','Score','Close','Date','Reasons']];
  for (const r of ranking(batch)) {
    const {listing:l,assessment:a,snapshot:s}=r;
    const rank=picks.indexOf(l.isin)+1;
    lines.push([batch.name,rank?String(rank):'',l.exchange,l.symbol,l.isin,l.strategy,
      a?.status??'Failed',String(a?.score??''),String(s?.close??''),s?.tradingDay??'',r.error??a?.reasons.join(' / ')??'']);
  }
  const escape=(x:string)=>'"'+(/^[=+@\-\s]/.test(x)?"'":'')+x.replaceAll('"','""')+'"';
  const file=new Blob([lines.map(row=>row.map(escape).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(file);
  a.download='private-shortlist-'+batch.id+'.csv';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

export function BatchReport({batch,prior,request,refresh}:{
  batch:Batch;prior?:Batch;request:RequestReport;refresh:()=>void;
}) {
  const [filter,setFilter]=useState('All');
  const rows=ranking(batch);
  const top=finalists(batch);
  const priorRows=prior ? ranking(prior):[];
  const priorPicks=prior ? finalists(prior):[];
  const visible=rows.filter(r=>filter==='All'||(filter==='Top' ? top.some(t=>t.listing.isin===r.listing.isin)
    : (r.assessment?.status??'Failed')===filter));
  return <div className="space-y-3">
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {['Top','Verify','Excluded','Failed'].map(key=>
        <button key={key} onClick={()=>setFilter(key)} className="secondary justify-between">
          {key==='Top'?'Shortlist':key}
          <strong className="text-lg text-emerald-300">{key==='Top'?top.length:rows.filter(r=>(r.assessment?.status??'Failed')===key).length}</strong>
        </button>)}
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <select aria-label="Show results" value={filter} onChange={e=>setFilter(e.target.value)}>
        {['All','Top','Candidate','Verify','Excluded','Failed'].map(v=><option key={v}>{v}</option>)}
      </select>
      <p>{visible.length} of {rows.length} companies · Expand a row for evidence and scenarios.</p>
      <button className="secondary ml-auto" onClick={()=>download(batch)}>Export private CSV</button>
    </div>
    <details className="panel">
      <summary>Preliminary score · Method and limitations</summary>
      <p>Three-year sales and diluted EPS growth, current ROCE and ROE, three-year cash conversion, sector-relative P/E, operating margin and price trend. Missing values earn no points. A score of 60 and all required checks are needed for the shortlist. Verify uses incomplete inputs. Check sector classifications manually.</p>
      <p>Confirm market cap, debt, pledge, governance and actual traded value separately. Check share adjustments before using price trends. This score is separate from the CSV financial screen. It does not predict returns.</p>
      {prior && <p>Comparison uses matched ISINs on the same exchange. Price changes exclude dividends and may reflect corporate actions.</p>}
    </details>
    {!visible.length && <p>No matching results. The shortlist is never filled with companies that failed the checks.</p>}
    {visible.map(({listing:l,snapshot:s,assessment:a,error})=>{
      const rank=top.findIndex(r=>r.listing.isin===l.isin)+1;
      const old=priorRows.find(r=>r.listing.isin===l.isin && r.listing.exchange===l.exchange);
      const oldRank=priorPicks.findIndex(r=>r.listing.isin===l.isin)+1;
      const change=old?.snapshot?.close && s?.close ? 100*(s.close/old.snapshot.close-1):null;
      return <details key={l.isin} className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        <summary className="grid cursor-pointer grid-cols-3 items-center gap-3 p-4 hover:bg-slate-800/50 md:grid-cols-[2fr_repeat(5,1fr)]">
          <div className="col-span-2 md:col-span-1"><strong className="text-sm">{rank>0 && <span className="text-emerald-300">#{rank} </span>}{l.symbol}</strong>
            <p>{l.exchange} · {l.name}</p></div>
          <div><strong className={rank?'text-emerald-300':'text-amber-300'}>{a?.status??'Failed'} ▾</strong><p>{a? a.score+'/100':'—'}</p></div>
          <div><p>Close ₹</p>{fmt(s?.close)}</div><div><p>Sales CAGR</p>{pct(a?.sales)}</div>
          <div><p>EPS CAGR</p>{pct(a?.eps)}</div><div><p>ROCE</p>{pct(s?.roce)}</div>
        </summary>
        {old && <p className="px-4 pb-2">Previous {oldRank?'#'+oldRank:old.assessment?.status??'failed'} · Score {old.assessment?.score??'—'} · Close change {pct(change)}</p>}
        <div className="space-y-4 border-t border-slate-800 p-4">
          <p>{l.isin} · {l.strategy||'No strategy label'} · {s?.sector||'Unknown sector'}</p>
          {error && <p role="alert" className="text-amber-300">{error}</p>}
          {s && a && <>
            <p>Checked {s.checked} · Close {s.tradingDay||'unavailable'} · {s.sessions} sessions · {s.checked!==indiaToday()?'Historical snapshot':'Current scan'}</p>
            {[...a.reasons,...s.warnings].map(v=><p key={v} className="text-amber-300">{v}</p>)}
            <div className="grid grid-cols-3 gap-3 md:grid-cols-6">
              {Object.entries(batchWeights).map(([key,max])=><div key={key}>
                <p>{key}</p><strong>{a.breakdown[key as keyof typeof batchWeights]}/{max}</strong>
              </div>)}
            </div>
            <p>{s.profile}</p>
            <div className="overflow-auto"><table>
              <thead><tr>{['Year end','Sales','PAT','EPS ₹','Operating profit','CFO','Assets','Current liabilities'].map(v=><th key={v}>{v}</th>)}</tr></thead>
              <tbody>{s.years.map(y=><tr key={y.period}><td>{y.period}</td>
                {[y.sales,y.profit,y.eps,y.operating,y.cfo,y.assets,y.currentLiabilities].map((v,i)=><td key={i}>{fmt(v)}</td>)}
              </tr>)}</tbody>
            </table></div>
            <p>Upstox consolidated annual values in ₹ crore except EPS. A dash indicates unavailable data.</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {Object.entries({'Quarter sales YoY':pct(s.quarterly),'ROE':pct(s.roe),'Operating margin':pct(a.margin),'3Y CFO / PAT':fmt(a.cash),
                'Company P/E':fmt(s.pe),'Sector P/E':fmt(s.sectorPE),'60-session change':pct(s.momentum),'200-session SMA ₹':fmt(s.sma)})
                .map(([label,v])=><div key={label}><p>{label}</p>{v}</div>)}
            </div>
            <div><strong>Ownership · change from previous reported period</strong>
              {!s.holders.length && <p>Unavailable</p>}
              {s.holders.map(h=><p key={h.category}>{h.category} · {h.period} · {pct(h.percent)} ({fmt(h.change,' pp')})</p>)}
            </div>
            <p>Reported actions · {s.actions.join(' • ')||'None returned'}</p>
            <p>Peer instruments · {s.peers.map(key=>batch.symbols.find(p=>p.isin===key.split('|')[1])?.symbol||key).join(' • ')||'None returned'}</p>
            <Scenarios eps={s.years[0]?.eps??0} price={s.close??0}/>
            {rank>0 && <Research publicOnly isin={l.isin} strategy="Balanced" request={request} refresh={refresh}/>}
          </>}
        </div>
      </details>;
    })}
  </div>;
}
