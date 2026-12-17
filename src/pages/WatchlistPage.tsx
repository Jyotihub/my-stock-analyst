import { useEffect, useState, type FormEvent } from 'react';
import { ChevronDown, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';
import { formatINR } from '../lib/portfolioMath';
import { entry, investors, key, type Disclosure, type Hours, type Report, type Stock, type WatchRow } from '../lib/watchlist';
import type { StockPrice } from '../types/database';

type Props={prices:Record<string,StockPrice>;onResearch:(stock:Stock)=>void;onInvestors:()=>void};
const field='min-w-0 rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm';
const stamp=(date:string)=>new Date(date).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
const text=(value:unknown)=>typeof value==='string'?value.trim():'';

export function WatchlistPage({prices,onResearch,onInvestors}:Props){
  const {user,session}=useAuth();
  const [items,setItems]=useState<WatchRow[]>([]);
  const [reports,setReports]=useState<Report[]>([]);
  const [holders,setHolders]=useState<Disclosure[]>([]);
  const [quotes,setQuotes]=useState<Record<string,StockPrice>>({});
  const [hours,setHours]=useState<Hours[]|null>(null);
  const [revision,reload]=useState(0);
  const [refresh,requestRefresh]=useState(0);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [warning,setWarning]=useState('');
  const [error,setError]=useState('');
  const [editing,setEditing]=useState<WatchRow>();
  const [now,setNow]=useState(Date.now);
  const token=session?.access_token;
  const owner=user?.id;

  useEffect(()=>{
    if(!owner) return;
    let ignore=false;
    async function load(){
      const [list,research,money]=await Promise.all([
        supabase.from('watchlists').select('*').eq('user_id',owner).order('created_at',{ascending:false}),
        supabase.from('stock_recommendations').select('symbol,exchange,created_at,bull_case,bear_case,key_risks,verdict,entry_policy,fair_value_estimate,attractive_buy_zone_low,strong_buy_zone_low,attractive_buy_zone_high,strong_buy_zone_high,stock_research(beginner_summary,fundamental_analysis)').eq('user_id',owner).order('created_at',{ascending:false}),
        supabase.from('investor_portfolios').select('symbol,investor_id,holding_pct,change_status,source_url,quarter_label,investor_profiles(investor_name,sync_quarter_label)').eq('user_id',owner).order('disclosed_at',{ascending:false,nullsFirst:false}).order('created_at',{ascending:false})
      ]);
      if(ignore) return;
      setLoading(false);
      setError(list.error?'Could not load the watchlist.':research.error||money.error?'Some saved research or investor disclosures could not be loaded.':'');
      setItems(list.data||[]);
      setReports((research.data||[]) as unknown as Report[]);
      setHolders((money.data||[]) as unknown as Disclosure[]);
    }
    void load();
    return ()=>{ignore=true};
  },[owner,revision]);

  useEffect(()=>{
    if(!items.length || !token){setBusy(false);return}
    const controller=new AbortController();
    let running=false;
    async function sync(){
      if(running || document.hidden) return;
      running=true;
      setBusy(true);
      const result:Record<string,StockPrice>={};
      let calendar:Hours[]|null=null;
      try{
        for(let i=0;i<items.length;i+=500){
          const response=await fetch('/api/market-data',{method:'POST',
            signal:AbortSignal.any([controller.signal,AbortSignal.timeout(45000)]),
            headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
            body:JSON.stringify({watchlist:true,items:items.slice(i,i+500).map(({symbol,exchange})=>({symbol,exchange}))})});
          if(!response.ok) throw Error();
          const data=await response.json();
          calendar=data.calendar;
          for(const price of data.updated) result[key(price)]=price;
        }
        if(controller.signal.aborted) return;
        setQuotes(result);
        setHours(calendar);
        const missing=items.length-Object.keys(result).length;
        setWarning(!calendar?'Session unavailable. Highlights paused.':missing?missing+' quotes unavailable. Check the trading symbols and Upstox access.':'');
      }catch{
        if(!controller.signal.aborted){
          setHours(null);
          setWarning('Upstox refresh failed. Showing saved prices without entry highlights.');
        }
      }finally{
        running=false;
        if(!controller.signal.aborted){setBusy(false);setNow(Date.now())}
      }
    }
    void sync();
    const timer=setInterval(sync,60000);
    const reportTimer=setInterval(()=>{if(!document.hidden) reload(v=>v+1)},300000);
    const clock=setInterval(()=>setNow(Date.now()),5000);
    document.addEventListener('visibilitychange',sync);
    return ()=>{controller.abort();clearInterval(timer);clearInterval(clock);clearInterval(reportTimer);document.removeEventListener('visibilitychange',sync)};
  },[items,token,refresh]);

  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!owner) return;
    const form=e.currentTarget;
    const fields=new FormData(form);
    const symbol=String(fields.get('symbol')).trim().toUpperCase();
    const preferred=Number(fields.get('preferred'))||null;
    const strong=Number(fields.get('strong'))||null;
    if(!/^[A-Z0-9&-]{1,25}$/.test(symbol)) return setError('Enter a valid trading symbol.');
    if(strong && preferred && strong>preferred) return setError('Strong entry must be at or below preferred entry.');
    const values={company_name:String(fields.get('company')).trim()||symbol,preferred_buy_price:preferred,strong_buy_price:strong};
    const result=editing?await supabase.from('watchlists').update(values).eq('id',editing.id).eq('user_id',owner):
      await supabase.from('watchlists').insert({...values,user_id:owner,symbol,exchange:fields.get('exchange')});
    if(result.error) return setError(result.error.code==='23505'?'Already on your watchlist. Use Edit to change levels.':'Could not save this stock.');
    form.reset();setEditing(undefined);reload(v=>v+1);
  }

  const combined={...prices,...quotes};
  const rows=items.map(row=>{
    const report=reports.find(r=>key(r)===key(row));
    const quote=quotes[key(row)];
    const zone=entry(row,quote,hours,now,report);
    const rank=zone.status==='Strong entry'?2:zone.status==='Preferred entry'?1:0;
    return {row,report,zone,rank,price:combined[key(row)],matches:investors(row,combined,holders)};
  }).sort((a,b)=>b.rank-a.rank);
  return <div className="space-y-5">
    <header className="flex flex-wrap justify-between items-center gap-3">
      <div><h1 className="text-2xl font-bold tracking-tight">Watchlist</h1>
        <p className="mt-1 text-xs text-slate-400">Upstox · Refreshes every minute while visible · Trade times in IST</p></div>
      <div className="flex items-center gap-4 text-xs">
        <span className="text-teal-300">{rows.filter(r=>r.rank===1).length} preferred</span>
        <span className="text-emerald-300">{rows.filter(r=>r.rank===2).length} strong</span>
        <button disabled={busy||!items.length} onClick={()=>requestRefresh(v=>v+1)} className="flex gap-2 rounded-lg border border-slate-700 px-3 py-2 disabled:opacity-60">
          <RefreshCw size={15} className={busy?'animate-spin':''}/>{busy?'Updating':'Refresh CMP'}</button>
      </div>
    </header>
    <form key={editing?.id||'new'} onSubmit={save} className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      <div className="flex flex-wrap items-end gap-3 text-xs text-slate-300">
        <label className="grid gap-2">Exchange<select name="exchange" disabled={!!editing} defaultValue={editing?.exchange} className={field}><option>NSE</option><option>BSE</option></select></label>
        <label className="grid min-w-32 flex-1 gap-2">Symbol<input name="symbol" required readOnly={!!editing} defaultValue={editing?.symbol} placeholder="Ticker" className={field+' uppercase'}/></label>
        <label className="grid min-w-32 flex-1 gap-2">Company<input name="company" defaultValue={editing?.company_name} placeholder="Optional" className={field}/></label>
        <label className="grid gap-2">Preferred ₹<input type="number" min=".01" step=".01" name="preferred" defaultValue={editing?.preferred_buy_price??''} placeholder="Upper limit" className={field+' w-32'}/></label>
        <label className="grid gap-2">Strong ₹<input type="number" min=".01" step=".01" name="strong" defaultValue={editing?.strong_buy_price??''} placeholder="Lower level" className={field+' w-32'}/></label>
        <button className="flex items-center gap-1 rounded-lg bg-emerald-600 px-4 py-3 font-semibold text-white"><Plus size={14}/>{editing?'Save changes':'Add stock'}</button>
        {editing&&<button type="button" className="py-3" onClick={()=>setEditing(undefined)}>Cancel</button>}
      </div>
      <p className="mt-3 text-xs text-slate-400">Preferred starts at the upper limit. Manual strong starts at or below the lower level. Review flags pause entries. Leave both blank to use research from the last 90 days.</p>
    </form>
    {error&&<p role="alert" className="text-sm text-rose-300">{error}</p>}
    {warning&&items.length>0&&<p role="status" className="text-sm text-amber-300">{warning}</p>}
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
      {!rows.length&&<p className="p-8 text-center text-sm text-slate-400">{loading?'Loading watchlist…':'Add a stock to track its entry levels.'}</p>}
      {rows.map(({row,report,zone,rank,price,matches})=>{
        const research=report?.stock_research;
        const risk=text(report?.key_risks?.[0])||text(report?.bear_case?.thesis);
        return <article key={row.id} className={'border-b border-l-4 border-b-slate-800 p-4 last:border-b-0 '+(/review/i.test(zone.status)?'border-l-amber-400 bg-amber-500/10':rank===2?'border-l-emerald-400 bg-emerald-500/20':rank?'border-l-teal-400 bg-teal-500/10':'border-l-transparent')}>
          <div className="grid grid-cols-2 items-center gap-4 text-sm lg:grid-cols-[1.4fr_1fr_1.35fr_1fr_auto]">
            <div><strong className="text-base">{row.symbol}</strong> <span className="text-xs text-slate-400">{row.exchange}</span>
              <p className="text-xs text-slate-300">{row.company_name===row.symbol?price?.company_name:row.company_name}</p></div>
            <div><div className="text-xs text-slate-400">CMP · {price?.data_source||'Upstox'}</div>
              <strong className="tabular-nums">{price?formatINR(price.cmp):'—'}</strong>
              <div className="text-xs text-slate-400">{price?.provider_at?stamp(price.provider_at):'Awaiting trade'}</div></div>
            <div><div className="text-xs text-slate-400">{zone.automatic?'Research':'Manual'} entry levels</div>
              <div>{zone.preferred?'Preferred '+(zone.preferredLow?formatINR(zone.preferredLow)+' – ':'≤ ')+formatINR(zone.preferred):'Preferred —'}</div>
              <div className="text-xs text-slate-300">{zone.strong?'Strong '+(zone.strongLow?formatINR(zone.strongLow)+' – ':'≤ ')+formatINR(zone.strong):'Strong —'}</div></div>
            <span title={report?.entry_policy?.reasons.join(' ')} className={'w-fit rounded-full px-3 py-1 text-xs font-semibold '+(rank===2?'bg-emerald-300 text-emerald-950':rank?'bg-teal-300 text-teal-950':/review/i.test(zone.status)?'bg-amber-400/20 text-amber-300':'bg-slate-800 text-slate-300')}>{zone.status}</span>
            <div className="flex gap-3">
              <button aria-label={'Edit '+row.symbol} onClick={()=>{setEditing(row);window.scrollTo({top:0,behavior:'smooth'})}}><Pencil size={16}/></button>
              <button aria-label={'Remove '+row.symbol} className="text-rose-400" onClick={async()=>{
                if(!confirm('Remove '+row.symbol+' from the watchlist?')) return;
                const result=await supabase.from('watchlists').delete().eq('id',row.id);
                if(result.error) return setError('Removal failed.');
                if(editing?.id===row.id) setEditing(undefined);
                reload(v=>v+1);
              }}><Trash2 size={16}/></button>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-300">
            {matches.length?matches.map(d=><a key={d.investor_id} className="text-sky-300 underline" href={d.source_url!} target="_blank" rel="noopener noreferrer">{d.investor_profiles?.investor_name} · {d.holding_pct}% · {d.quarter_label} ↗</a>):
              <button onClick={onInvestors} className="text-sky-300">No sourced match · Open Smart Money</button>}
            <button className="ml-auto text-emerald-300" onClick={()=>onResearch({symbol:row.symbol,exchange:row.exchange,company_name:row.company_name===row.symbol?price?.company_name||row.symbol:row.company_name})}>Open research ↗</button>
          </div>
          {report?<details className="mt-3 text-xs leading-relaxed">
            <summary className="flex cursor-pointer items-center gap-2 text-slate-300"><ChevronDown size={16}/>Business, upside and risks · AI research from {stamp(report.created_at)}</summary>
            <p className="my-2">{text(research?.fundamental_analysis?.business_model)||text(research?.beginner_summary)||'Business description unavailable.'}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <p><strong className="block text-emerald-300">Upside case</strong>{text(report.bull_case?.thesis)||'No upside case saved.'}</p>
              <p><strong className="block text-amber-300">Key risk</strong>{risk||'No risk analysis saved.'}</p>
            </div>
          </details>:<p className="mt-2 text-xs text-slate-400">Run Stock Research to add a business overview, upside case and risks.</p>}
        </article>;
      })}
    </div>
  </div>;
}
