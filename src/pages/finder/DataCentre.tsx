import { useState } from 'react';
import { Download, FileUp, FlaskConical } from 'lucide-react';
import { additions, header, keyOf, kinds, parseCSV, type Input, type Kind } from '../../lib/finder/input';
import { exampleCSV } from '../../lib/finder/example';
import { supabase } from '../../lib/supabase';

const descriptions = {
  annual: 'Consolidated annual accounts. Six year ends for Balanced and Compounders, four for Emerging.',
  quote: 'Import at least 60 daily closes per ISIN within 110 days. Use operating, financial or other. Include outstanding shares in crore and daily traded value in ₹ crore.',
  quarter: 'Individual quarters on a consolidated basis. Add at least five consecutive quarters for year-on-year growth.',
  review: 'Use clear, review, blocked or unknown for audit. Enter pledge as a percentage. Rate governance, business quality and industry opportunity from 0 to 4 with supporting notes.',
};

function download(kind:Kind, example:boolean) {
  const csv = example ? exampleCSV(kind) : header(kind)+'\n';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  a.download = kind + (example ? '-example' : '-template') + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href),1000);
}

export function DataCentre({saved, onSave, onExample, ready}:{
  saved:Input[]; onSave:(rows:Input[])=>void; onExample:()=>void; ready:boolean;
}) {
  const [pending,setPending] = useState<Input[]>([]);
  const [notice,setNotice] = useState('');
  const [busy,setBusy] = useState(false);
  async function preview(files: File[]) {
    setBusy(true); setPending([]); setNotice('');
    try {
      if (files.reduce((n,f)=>n+f.size,0)>5_000_000) throw Error('Select up to 5 MB per import.');
      const inputs = (await Promise.all(files.map(async f => parseCSV(await f.text())))).flat();
      if (inputs.some(r=> new URL(r.payload.source).hostname.endsWith('.invalid'))) {
        throw Error('Example records are read-only. Choose Try example to explore them.');
      }
      if (inputs.length>5000) throw Error('Limit each import to 5,000 records.');
      const next:Input[] = [];
      // Prevent conflicting rows across files in the same import.
      const fresh = additions(saved,inputs);
      const groups = new Map<string,Input>();
      for (const row of fresh) {
        const key = keyOf(row);
        const old = groups.get(key);
        if (old) additions([old],[row]);
        else { groups.set(key,row); next.push(row); }
      }
      setPending(next);
      setNotice(next.length+' new records · '+(inputs.length-next.length)+' already present');
    } catch (e) { setNotice((e as Error).message); }
    finally { setBusy(false); }
  }
  async function save() {
    setBusy(true);
    try {
      const {error} = await supabase.from('finder_inputs').insert(pending);
      if (error) throw Error(error.message);
      setNotice('Saved '+pending.length+' records. The screen has been recalculated.');
      onSave([...saved,...pending]); setPending([]);
    } catch(e) { setNotice('Import failed. '+(e as Error).message); }
    finally { setBusy(false); }
  }

  return <div className="space-y-4 pt-4">
    <p>Use one CSV per record type. Select several files together. Amounts are in ₹ crore except per-share values in ₹. Use ISO dates, plain decimals, and HTTPS evidence links. Leave unknown optional fields empty.</p>
    {kinds.map(kind => <div key={kind} className="flex flex-wrap items-center gap-3 border-t border-slate-800 pt-3">
      <div className="min-w-[180px] flex-1"><strong className="capitalize">{kind} · {saved.filter(r=>r.kind===kind).length} saved</strong>
        <p>{descriptions[kind]}</p></div>
      <button className="secondary" onClick={()=>download(kind,false)}><Download size={14}/>Template</button>
      <button className="secondary" onClick={()=>download(kind,true)}>Example CSV</button>
    </div>)}
    <div className="flex flex-wrap items-center gap-3">
      <button className="secondary" onClick={onExample}><FlaskConical size={15}/>Try example</button>
      <label className="file-select flex flex-wrap items-center gap-2"><FileUp size={15}/>Preview CSV
        <input className="max-w-full" type="file" accept=".csv" multiple disabled={busy || !ready}
          onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value='';if(files.length) void preview(files);}}/>
      </label>
    </div>
    {notice && <div role="status" className="text-amber-300">{notice}</div>}
    {!!pending.length && <>
      <div className="max-h-52 overflow-auto">
        <table><thead><tr><th>ISIN</th><th>Period</th><th>Published</th><th>Type</th><th>Values</th></tr></thead>
          <tbody>{pending.slice(0,50).map((r,i)=><tr key={i}><td>{r.isin}</td><td>{r.period}</td><td>{r.published}</td><td>{r.kind}</td>
            <td>{Object.entries(r.payload).map(([k,v])=>k+' '+v).join(' • ')}</td></tr>)}</tbody>
        </table>
      </div>
      <p>Showing the first 50 rows at most. Saving appends all new records. Corrections require a later publication date.</p>
      <div className="flex gap-3"><button className="primary" disabled={busy || !ready} onClick={save}>Save {pending.length} records</button>
        <button className="secondary" disabled={busy} onClick={()=>setPending([])}>Cancel</button></div>
    </>}
  </div>;
}
