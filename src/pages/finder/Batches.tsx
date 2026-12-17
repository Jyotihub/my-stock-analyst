import { useCallback, useEffect, useState } from 'react';
import { ListChecks, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { supabase } from '../../lib/supabase';
import { indiaToday } from '../../lib/finder/input';
import { parseList, type Batch, type Preview, type Venue } from '../../lib/finder/batch';
import { BatchReport } from './BatchReport';
import type { RequestReport } from './Details';
import type { Budget } from '../../lib/finder/store';
import './finder.css';

type Summary = Omit<Batch,'results'>;
const describe=(b:Summary)=>b.name+' · '+new Date(b.created_at).toLocaleString('en-IN')+' · '+b.status;

export default function Batches() {
  const {session,user}=useAuth();
  const token=session?.access_token;
  const uid=user?.id;
  const [raw,setRaw]=useState('');
  const [venue,setVenue]=useState<Venue>('NSE');
  const [target,setTarget]=useState(10);
  const [name,setName]=useState('Shortlist '+indiaToday());
  const [preview,setPreview]=useState<Preview & {ready:boolean}>();
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const [dbError,setDbError]=useState('');
  const [history,setHistory]=useState<Summary[]>([]);
  const [selected,select]=useState('');
  const [current,setCurrent]=useState<Batch>();
  const [compare,setCompare]=useState('');
  const [prior,setPrior]=useState<Batch>();
  const [budget,setBudget]=useState<Budget>();
  const active=history.find(b=>b.id===selected);
  const running=active?.status==='running'||active?.status==='queued';
  const polling=running && Date.now()-Date.parse(active.updated_at)<200000;
  const load=useCallback(async()=>{
    if (!uid) return;
    const {data,error}=await supabase.from('finder_batches')
      .select('id,name,created_at,updated_at,status,processed,target,message,symbols')
      .eq('user_id',uid).order('created_at',{ascending:false}).limit(40);
    if (error) { setDbError('Cannot read batches. Check migration 011 and owner access.');return; }
    setDbError('');
    setHistory(data as Summary[]);
    select(value=>value||data[0]?.id||'');
  },[uid]);
  useEffect(()=>{
    void load();
  },[load]);
  useEffect(()=>{
    if (!polling || !uid) return;
    // Poll only the current batch counters. Retrieve snapshots once at completion.
    let live=true;
    const timer=setInterval(async()=>{
      const {data,error}=await supabase.from('finder_batches')
        .select('status,processed,message,updated_at').eq('id',selected).eq('user_id',uid).single();
      if (!live) return;
      if (error) {setNote('Cannot read progress. Use Refresh to retry.');return;}
      setHistory(all=>all.map(h=>h.id===selected ? {...h,...data} : h));
    },8000);
    return ()=>{live=false;clearInterval(timer);};
  },[polling,uid,selected]);
  useEffect(()=>{
    let live=true;
    setCurrent(undefined);
    setPrior(undefined);
    if (uid && active?.status==='completed') {
      void supabase.from('finder_batches').select('*').eq('user_id',uid)
        .in('id',compare?[selected,compare]:[selected]).then(({data,error})=>{
          if (!live) return;
          if (error) setNote('Unable to load results.');
          else {
            setCurrent(data.find(b=>b.id===selected));
            setPrior(data.find(b=>b.id===compare));
          }
        });
    }
    return ()=>{live=false;};
  },[selected,active?.status,active?.updated_at,compare,uid]);

  const call=useCallback(async(path:string,body?:object)=>{
    if (!token) throw Error('Sign in again.');
    const res=await fetch('/api/'+path,{
      method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined,
    });
    if (res.status===202) return {};
    if (!res.headers.get('content-type')?.includes('application/json')) {
      if (res.ok && path.endsWith('-background')) return {};
      throw Error('Start the portal using Netlify Dev and check the function logs.');
    }
    const data=await res.json();
    if (!res.ok) throw Error(data.error||'Request failed');
    return data;
  },[token]);
  const refresh=useCallback(()=>{
    void call('finder-research').then(setBudget).catch(()=>setBudget(undefined));
  },[call]);
  useEffect(()=>{refresh();},[refresh]);
  const request:RequestReport=(isin,strategy,confirm)=>call('finder-research',{isin,strategy,confirm,batchId:selected});
  async function perform(action:()=>Promise<void>) {
    setBusy(true);setNote('');
    try { await action(); }
    catch(e) { setNote(e instanceof Error?e.message:'Request failed'); }
    finally { setBusy(false); }
  }
  async function start(id:string,retry=false) {
    await call('upstox-worker-background',{id,retry});
    setTimeout(()=>void load(),2000);
    setNote('Worker requested. If queued, check for another running batch. Progress updates every eight seconds.');
    await load();
  }
  async function create() {
    if (!preview) return;
    const {id}=await call('upstox-batch',{name,raw,venue,target,confirm:JSON.stringify(preview.accepted)});
    setPreview(undefined);select(id);setCompare('');
    await load();
    await start(id);
  }

  return <div className="finder space-y-4">
    <section className="panel space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="flex items-center gap-2 text-base font-semibold"><ListChecks size={18} className="text-emerald-400"/>Analyse your Screener shortlist</h2>
          <p>Paste up to 50 mid or small-cap equities. Upstox supplies financials and prices after validation.</p></div>
        <span className="inline-flex items-center gap-1 text-emerald-300"><ShieldCheck size={15}/> Read-only · No orders</span>
      </div>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
        <label>Batch name<input maxLength={90} type="text" value={name} onChange={e=>setName(e.target.value)}/></label>
        <label>Default exchange<select value={venue} onChange={e=>{setVenue(e.target.value as Venue);setPreview(undefined);}}>
          <option>NSE</option><option>BSE</option></select></label>
        <label>Shortlist size<select value={target} onChange={e=>setTarget(+e.target.value)}>
          <option value={10}>Up to 10</option><option value={20}>Up to 20</option></select></label>
        <label className="sm:col-span-3">Symbols
          <textarea rows={4} value={raw} maxLength={12000} className="rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-sm text-slate-100"
            placeholder="POLYCAB, KEI, NSE:DIXON" onChange={e=>{setRaw(e.target.value);setPreview(undefined);}}/>
        </label>
        <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
          <button className="primary" disabled={!raw.trim()} onClick={()=>perform(async()=>{
            parseList(raw,venue);
            setPreview(await call('upstox-batch',{raw,venue}));
          })}>{busy?'Working…':'Validate symbols'}</button>
          <label className="file-select">Or load CSV <input type="file" accept=".csv" className="max-w-full" onChange={e=>{
            const file=e.target.files?.[0];e.target.value='';
            if(file) void perform(async()=>{
              if(file.size>12000) throw Error('Use a CSV up to 12 KB.');
              setRaw(await file.text());setPreview(undefined);
            });
          }}/></label>
        </div>
      </fieldset>
      <p>Separate tickers with commas or new lines. CSV header <code>symbol,exchange,strategy</code> · <a href="/shortlist.csv" download>Example CSV</a>. First exchange wins for duplicate ISINs.</p>
      {preview && <div className="space-y-3">
        <h4>{preview.accepted.length} valid · {preview.issues.length} skipped</h4>
        {preview.issues.map((v,i)=><p key={i} className="text-amber-300">{v}</p>)}
        <div className="max-h-56 overflow-auto"><table><thead><tr><th>Ticker</th><th>ISIN</th><th>Company</th><th>Strategy label</th></tr></thead>
          <tbody>{preview.accepted.map(r=><tr key={r.isin}><td>{r.exchange}:{r.symbol}</td><td>{r.isin}</td><td>{r.name}</td><td>{r.strategy}</td></tr>)}</tbody>
        </table></div>
        <p>Up to {preview.accepted.length*10} read-only Upstox requests. No AI calls. Saves private summaries in your Supabase project.</p>
        {!preview.ready && <p className="text-amber-300">Set UPSTOX_ANALYTICS_TOKEN in the server environment and restart.</p>}
        <button className="primary" disabled={busy || !preview.ready || !!dbError || !name.trim() || !preview.accepted.length || history.some(b=>b.status==='running')}
          onClick={()=>perform(create)}>Start analysis</button>
      </div>}
    </section>
    {dbError && <p role="alert" className="text-amber-300">{dbError}</p>}
    {note && <p role="status">{note}</p>}
    <section className="panel space-y-3">
      <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">Research history</h3>
        <button className="secondary" onClick={()=>void load()}>Refresh</button></div>
      {!history.length && <p>Completed and interrupted batches will appear here. For a provider-free example, open Financial screen → Try example.</p>}
      {!!history.length && <div className="grid gap-3 md:grid-cols-2">
        <label>Batch<select value={selected} onChange={e=>{select(e.target.value);setCompare('');setNote('');}}>
          {history.map(h=><option key={h.id} value={h.id}>{describe(h)}</option>)}</select></label>
        {active?.status==='completed' && <label>Compare with earlier batch<select value={compare} onChange={e=>setCompare(e.target.value)}>
          <option value="">No comparison</option>
          {history.filter(h=>h.status==='completed'&&h.created_at<active.created_at).map(h=><option key={h.id} value={h.id}>{describe(h)}</option>)}
        </select></label>}
      </div>}
      {active && <>
        <p>{active.processed} / {active.symbols.length} processed · {active.status} · {active.message}</p>
        <progress className="w-full accent-emerald-400" max={active.symbols.length} value={active.processed}/>
        {(active.status==='queued'||active.status==='paused'||(active.status==='running' && Date.now()-Date.parse(active.updated_at)>180000)) &&
          <button className="secondary" disabled={busy} onClick={()=>perform(()=>start(active.id))}>Resume remaining</button>}
        {current && Object.values(current.results).some(r=>'error' in r) &&
          <button className="secondary" disabled={busy} onClick={()=>perform(()=>start(active.id,true))}>Retry failed companies</button>}
        <button className="secondary ml-2" onClick={()=>{
          setRaw('symbol,exchange,strategy\n'+active.symbols.map(l=>[l.symbol,l.exchange,l.strategy].join(',')).join('\n'));
          setPreview(undefined);setName('Follow-up '+indiaToday());setTarget(active.target);
          setNote('List loaded above. Validate to create a new snapshot.');
        }}>Reuse list</button>
      </>}
      <p>Optional public-source AI reports · {budget?budget.used+' / '+budget.limit+' attempts this UTC month':'Budget unavailable'}
        {budget && (!budget.ready||!budget.limit) && ' · New reports disabled'}</p>
    </section>
    {current && current.id===selected && <BatchReport key={selected} batch={current} prior={prior} request={request} refresh={refresh}/>}
  </div>;
}
