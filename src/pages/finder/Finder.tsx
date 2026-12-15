import { useCallback, useEffect, useMemo, useState } from 'react';
import { Database, FlaskConical, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { supabase } from '../../lib/supabase';
import { exampleDate, exampleInputs } from '../../lib/finder/example';
import { indiaToday, type Input } from '../../lib/finder/input';
import { screen, strategies, type Strategy } from '../../lib/finder/screen';
import { loadInputs, type Budget } from '../../lib/finder/store';
import { DataCentre } from './DataCentre';
import { Details, number, type RequestReport } from './Details';
import './finder.css';

export default function Finder() {
  const {user,session} = useAuth();
  const [saved,setSaved] = useState<Input[]>([]);
  const [example,setExample] = useState(false);
  const [ready,setReady] = useState(false);
  const [error,setError] = useState('');
  const [strategy,setStrategy] = useState<Strategy>('Balanced');
  const [date,setDate] = useState(indiaToday);
  const [filter,setFilter] = useState('All');
  const [search,setSearch] = useState('');
  const [sector,setSector] = useState('');
  const [limit,setLimit] = useState(20);
  const [budget,setBudget] = useState<Budget>();
  const [min,setMin] = useState('');
  const [max,setMax] = useState('');
  const [liquidity,setLiquidity] = useState('');
  const [centre,setCentre] = useState(false);
  const owner = user?.id;
  const token = session?.access_token;
  const refresh = useCallback(()=>{
    if (!token) return;
    fetch('/api/finder-research',{headers:{Authorization:'Bearer '+token}})
      .then(r=>r.ok ? r.json() : undefined).then(setBudget).catch(()=>setBudget(undefined));
  },[token]);
  useEffect(()=>{refresh();},[refresh]);
  useEffect(()=>{
    let live = true;
    if (owner) loadInputs(supabase,owner).then(rows=>{
      if (live) { setSaved(rows); setReady(true); }
    }).catch(()=>{if(live) setError('Saved inputs unavailable. Check your owner access and migration 010. The example still works.');});
    return ()=>{live=false;};
  },[owner]);
  const request: RequestReport = async (isin,strategy,confirm)=>{
    const res = await fetch('/api/finder-research',{
      method:'POST', headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({isin,strategy,confirm}),
    });
    const data = await res.json();
    if (!res.ok) throw Error(data.error || 'Research unavailable');
    return data;
  };
  function switchData(useExample:boolean) {
    setExample(useExample); setDate(useExample?exampleDate:indiaToday());
    setFilter('All'); setSector(''); setSearch(''); setCentre(false);
    setMin(''); setMax(''); setLiquidity(''); setStrategy('Balanced');
  }
  const rules = strategies[strategy];
  const data = useMemo(()=>example ? exampleInputs() : saved,[example,saved]);
  const valid = !!date && date<=indiaToday() && +(min||rules.min)>=0 && +(max||rules.max)>=+(min||rules.min) && +liquidity>=0;
  const results = useMemo(()=> valid ? screen(data,{strategy,asOf:date,min:+(min||rules.min),
    max:+(max||rules.max),liquidity:+(liquidity||2)}) : [],[data,date,strategy,min,max,liquidity,valid,rules]);
  const sectors = [...new Set(results.map(r=>r.q?.sector).filter(Boolean))].sort();
  const shortlist = results.filter(r=>r.eligible);
  const active = !example && !min && !max && !liquidity && date===indiaToday();
  const visible = results.filter(c=>{
    const matches = [c.isin,c.q?.symbol,c.q?.company].join(' ').toLowerCase().includes(search.trim().toLowerCase());
    return matches && (!sector || sector===c.q?.sector) && (filter==='All'||(filter==='Qualified'?c.eligible:c.status===filter));
  });
  const statuses = ['All','Qualified','Priority','Research','Verify','Watchlist','Risk review','Below threshold','Excluded'];
  return <div className="finder space-y-4">
    <section className="panel space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold"><ShieldCheck size={18} className="text-emerald-400"/>
            {example?'Fictional example · 30 Jun 2025':'Financial screen'}</h2>
          <p>Screen imported companies without market, search or AI requests. Expand a row to inspect its evidence.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="secondary" onClick={()=>switchData(!example)}><FlaskConical size={15}/>{example?'Return to my data':'Try example'}</button>
          <button className="primary" aria-expanded={centre} onClick={()=>setCentre(!centre)}><Database size={15}/>Data centre</button>
        </div>
      </div>
      {error && <p role="alert" className="text-amber-300">{error}</p>}
      <div className={centre?'':'hidden'}>
        <DataCentre key={String(example)} saved={saved} onSave={rows=>{setSaved(rows);switchData(false);}} onExample={()=>switchData(true)} ready={ready}/>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Object.entries({'Companies':results.length,'Qualified':shortlist.length,'Need verification':results.filter(c=>c.status==='Verify').length,
          'Excluded':results.filter(c=>c.status==='Excluded').length}).map(([name,count])=>
          <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3" key={name}>
            <span className="text-slate-400">{name}</span><div className={'mt-1 text-xl font-semibold '+(name==='Qualified'?'text-emerald-400':'')}>{count}</div>
          </div>)}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <label>Strategy<select value={strategy} onChange={e=>{setStrategy(e.target.value as Strategy);setMin('');setMax('');}}>
          {Object.keys(strategies).map(s=><option key={s}>{s}</option>)}</select></label>
        <label>As of<input type="date" max={indiaToday()} value={date} onChange={e=>{setDate(e.target.value);setSector('');}}/></label>
        <label>Min cap ₹ Cr<input type="number" min="0" placeholder={String(rules.min)} value={min} onChange={e=>setMin(e.target.value)}/></label>
        <label>Max cap ₹ Cr<input type="number" min="0" placeholder={String(rules.max)} value={max} onChange={e=>setMax(e.target.value)}/></label>
        <label>Median traded ₹ Cr<input type="number" min="0" step="0.1" placeholder="2" value={liquidity} onChange={e=>setLiquidity(e.target.value)}/></label>
      </div>
      {!valid && <p role="alert">Check the date and non-negative limits. Maximum cap must be at least the minimum.</p>}
      <p>{rules.years} years · Sales CAGR ≥ {rules.sales}% · EPS CAGR ≥ {rules.eps}% · ROCE ≥ {rules.roce}% · Debt/equity ≤ {rules.debt} · CFO/PAT ≥ {rules.cash}</p>
      <details><summary>How to read this screen</summary>
        <p className="mt-2">The score combines financial rules with your evidence ratings. Rankings are provisional until qualification. Coverage measures data availability. Higher risk points indicate more concerns. Neither measure is a probability. Missing inputs earn no points. Priority requires 85 score, 85 coverage and risk up to 30. Research requires 75 score, 80 coverage and risk up to 45. Eligibility checks apply first.</p>
        <p>Historical views include filings published by the selected date. They depend on the records you imported and are not a survivorship-free backtest. These rules are unvalidated research hypotheses.</p>
      </details>
    </section>
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 px-4 py-3">
      <div><strong>Targeted reports · UTC month</strong>
        <p>{budget ? budget.used+' of '+budget.limit+' attempts reserved'+(!budget.limit || !budget.ready ? ' · New requests disabled' : '') : 'Budget unavailable'}
        {' · '}One advanced search and at most one Gemini call per new attempt. Seven-day reuse.</p>
        <p>{active?'Available for the first ten qualified companies.':'Use current saved data and preset limits for targeted research.'} Other portal features have separate usage.</p>
      </div>
      <button className="secondary" onClick={refresh}>Check usage</button>
    </div>
    {data.length===0 ? <section className="panel py-9 text-center">
      <h3 className="text-base font-semibold">{ready || error?'Import annual accounts, daily quotes and an evidence review':'Reading saved records…'}</h3>
      <p className="mt-1">Download CSV templates from the data centre or explore three fictional companies.</p>
      <button className="secondary mt-4" onClick={()=>switchData(true)}>Explore example</button>
    </section> : <>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Filter companies" placeholder="Company, symbol or ISIN" value={search} onChange={e=>setSearch(e.target.value)}/>
        <select aria-label="Sector" value={sector} onChange={e=>setSector(e.target.value)}>
          <option value="">All sectors</option>{sectors.map(s=><option key={s}>{s}</option>)}</select>
        <select aria-label="Status" value={filter} onChange={e=>setFilter(e.target.value)}>
          {statuses.map(s=><option key={s}>{s}</option>)}</select>
        <span className="ml-auto text-slate-400">{visible.length} results</span>
      </div>
      {!visible.length && <p>No matches. Check filters and filing dates.</p>}
      {visible.slice(0,limit).map(c=><details key={[c.isin,date,strategy,example,saved.length].join('/')} className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        <summary className="grid grid-cols-3 items-center gap-3 p-4 hover:bg-slate-800/50 sm:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
          <div className="col-span-2 min-w-0 sm:col-span-1"><div className="text-sm font-semibold text-white">{c.q?.company||c.isin}</div>
            <p>{c.q?.symbol} {c.q?.exchange} · {c.isin}</p><p>{c.q?.sector} · ₹{number(c.cap)} Cr</p>
            <p>₹{number(c.price)} · {c.quote?.period||'No close'}</p></div>
          <strong className={c.eligible?'text-emerald-400':'text-amber-300'}>{c.status} ▾</strong>
          {Object.entries({Score:c.score,Coverage:c.confidence,Risk:c.risk}).map(([label,v])=>
            <div key={label}><p>{label}</p><strong className="text-base">{v}</strong><span className="text-slate-500"> / 100</span></div>)}
        </summary>
        <Details c={c} strategy={strategy} request={active && shortlist.slice(0,10).includes(c) ? request : undefined} refresh={refresh}/>
      </details>)}
      {visible.length>limit && <button className="secondary" onClick={()=>setLimit(limit+20)}>Show 20 more</button>}
    </>}
  </div>;
}
