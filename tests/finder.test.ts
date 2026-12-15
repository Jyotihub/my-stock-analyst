import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { additions, header, kinds, parseCSV, type Input } from '../src/lib/finder/input';
import { exampleCSV, exampleDate, exampleInputs } from '../src/lib/finder/example';
import { screen, snapshot, scenario, weights } from '../src/lib/finder/screen';

const rows = exampleInputs();
const options = {strategy:'Balanced', asOf:exampleDate} as const;
const first = rows.filter(r=>r.isin===rows[0].isin);
const modify = (kind:Input['kind'], fields:Record<string,string>) =>
  first.map(r=>r.kind===kind ? {...r,payload:{...r.payload,...fields}} : r);

test('demo covers acceptance, exclusion and incomplete evidence with reproducible totals',()=>{
  const results = screen(rows,options);
  expect(results.map(c=>c.status).sort()).toEqual(['Excluded','Priority','Verify']);
  expect(results[0].isin).toBe('INE000Z01019');
  expect(results[0].metrics.sales).toBeCloseTo(28,1);
  expect(results[0].cap).toBe(3500);
  expect(results[0].score).toBe(Object.values(results[0].scorecard).reduce((a,b)=>a+b,0));
  expect(Object.values(weights).reduce((a,b)=>a+b,0)).toBe(100);
  expect(screen([...rows].reverse(),options)).toEqual(results);
  expect(results.filter(c=>c.eligible)).toHaveLength(1);
});

test('quoted CSV accepts commas, line breaks and doubled quotes in evidence',()=>{
  const csv = exampleCSV('review').replace('Fictional evidence for demonstration only','"Quoted, ""audit""\nnotes"');
  expect(parseCSV('\uFEFF'+csv)[0].payload.notes).toBe('Quoted, "audit"\nnotes');
});
test.each([
  ['INE000Z01019','INE000Z01011'],['2025-06-30','2025-02-30'],['NSE','LSE'],
  ['350','NaN'],['350','-1'],['https://','javascript:'],['2025-06-30','2099-01-01'],
])('rejects invalid input %s to %s',(from,to)=>{
  expect(()=>parseCSV(exampleCSV('quote').replace(from,to))).toThrow();
});
test('duplicate imports are idempotent but conflicting facts and venue changes are rejected',()=>{
  expect(additions(first,first)).toHaveLength(0);
  expect(()=>additions(first,modify('quote',{price:'555'}))).toThrow(/Conflicting/);
  expect(()=>additions(first,modify('quote',{exchange:'BSE'}))).toThrow(/exchange/);
  const csv = exampleCSV('quote');
  expect(()=>parseCSV(csv+csv.split('\n')[1])).toThrow(/Duplicate/);
});
test('as-of dates exclude later filings and select the applicable revision irrespective of input order',()=>{
  const a = first[0];
  const b = {...a,published:'2022-02-02',payload:{...a.payload,eps:'10'}};
  expect(snapshot([b,a],'2020-04-01')).toEqual([]);
  expect(snapshot([b,a],'2021-02-02')).toEqual([a]);
  expect(snapshot([b,a],'2023-02-02')).toEqual([b]);
});
test('six annual observations needed for five growth intervals',()=>{
  const reduced = first.slice(1);
  expect(screen(reduced,options)[0].status).toBe('Verify');
  expect(screen(reduced,{...options,strategy:'Emerging'})[0].eligible).toBe(true);
});
test('stale prices, blocked reviews and weak cash flows cannot qualify',()=>{
  expect(screen(first,{...options,asOf:'2025-07-06'})[0].status).toBe('Verify');
  expect(screen(modify('review',{audit:'blocked'}),options)[0].status).toBe('Excluded');
  expect(screen(modify('review',{pledge_pct:''}),options)[0].status).toBe('Verify');
  expect(screen(modify('annual',{cfo:'-1'}),options)[0].eligible).toBe(false);
  expect(screen(modify('quote',{category:'financial'}),options)[0].eligible).toBe(false);
  expect(screen(rows,{...options,min:50000}).some(c=>c.eligible)).toBe(false);
});
test('a single liquid close or old sessions cannot establish trading liquidity',()=>{
  const one = first.filter(r=>r.kind!=='quote' || r.period===exampleDate);
  expect(screen(one,options)[0].status).toBe('Verify');
  expect(screen(one,options)[0].metrics.liquidity).toBeNaN();
});
test('earnings scenario and reverse growth agree',()=>{
  const s = scenario(10,200,7,25,25);
  expect(s.target).toBeCloseTo(1192.09,2);
  expect(scenario(10,200,7,s.requiredFor10x,25).multiple).toBeCloseTo(10);
});

test('repository templates and examples match the in-app downloads',()=>{
  for (const kind of kinds) {
    const csv = (suffix:string)=>readFileSync('docs/finder/'+kind+'-'+suffix+'.csv','utf8').replaceAll('\r','');
    expect(csv('template')).toBe(header(kind)+'\n');
    expect(csv('example')).toBe(exampleCSV(kind));
  }
});
