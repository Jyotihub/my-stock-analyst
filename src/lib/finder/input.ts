const fields = {
  annual: 'sales,pat,eps,ebit,equity,capital,debt,interest,cfo,capex,receivables',
  quarter: 'sales,pat,eps',
  quote: 'symbol,exchange,company,sector,category,price,shares_cr,traded_cr,adjusted,benchmark',
  review: 'audit,pledge_pct,governance,business,opportunity,peer_pe,normal_pe,notes',
} as const;
export type Kind = keyof typeof fields;
export type Input = {
  isin: string; kind: Kind; period: string; published: string;
  payload: Record<string, string>;
};
export const kinds = Object.keys(fields) as Kind[];
export const header = (kind: Kind) => 'isin,period,published,source,' + fields[kind];
export const keyOf = (r: Input) => [r.isin, r.kind, r.period, r.published].join('/');
export const indiaToday = () => new Date(Date.now() + 19800000).toISOString().slice(0,10);
export const age = (date: string, asOf: string) => (Date.parse(asOf) - Date.parse(date)) / 86400000;
const dateOK = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s))
  && new Date(s).toISOString().startsWith(s);

export function webLink(s: string) {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch { return false; }
}

// One Indian main listing per ISIN for the price series. No mixing exchanges.
function validISIN(s: string) {
  if (!/^IN[A-Z0-9]{9}\d$/.test(s)) return false;
  const digits = [...s].map(c => parseInt(c,36)).join('');
  return [...digits].reverse().reduce((sum,c,i) => {
    const n = Number(c) * (1 + i % 2);
    return sum + n - (n > 9 ? 9 : 0);
  },0) % 10 === 0;
}

export function validate(row: Input, today = indiaToday()) {
  const {isin, kind, period, published, payload: p} = row;
  if (!validISIN(isin)) throw Error('Invalid Indian ISIN or check digit');
  if (!kinds.includes(kind) || !dateOK(period) || !dateOK(published) || published < period || published > today)
    throw Error('Use valid dates with period <= published <= today');
  if (!webLink(p.source)) throw Error('An HTTPS source is required');
  const choices: Record<string,string[]> = {
    exchange: ['NSE','BSE'], category: ['operating','financial','other'],
    audit: ['clear','review','blocked','unknown'],
  };
  for (const field of ['source', ...fields[kind].split(',')]) {
    const v = p[field];
    if (typeof v !== 'string' || v.length > 1000) throw Error('Invalid ' + field);
    if (!v && ['adjusted','benchmark','peer_pe','normal_pe','pledge_pct','business','opportunity','governance'].includes(field)) continue;
    if (!v) throw Error('Missing ' + field);
    if (choices[field]) {
      if (!choices[field].includes(v)) throw Error(field + ' must be ' + choices[field].join(' / '));
    } else if (field === 'symbol') {
      if (!/^[A-Z0-9&-]{1,25}$/.test(v)) throw Error('Invalid symbol');
    } else if (!['company','sector','source','notes'].includes(field)) {
      const n = Number(v);
      if (!/^-?\d+(\.\d+)?$/.test(v) || !Number.isFinite(n) || Math.abs(n) > 1e12)
        throw Error('Invalid number for ' + field);
      if (['price','shares_cr','adjusted','benchmark','peer_pe','normal_pe'].includes(field) && n <= 0)
        throw Error(field + ' must be positive');
      if (['sales','debt','interest','capex','receivables','traded_cr','pledge_pct'].includes(field) && n < 0)
        throw Error(field + ' cannot be negative');
      if (field === 'pledge_pct' && n > 100) throw Error('Invalid pledge percentage');
      if (['business','opportunity','governance'].includes(field) && !['0','1','2','3','4'].includes(v))
        throw Error(field + ' needs a 0-4 evidence rating');
    }
  }
  if (kind === 'review' && p.notes.length < 12) throw Error('Explain the review in notes');
  return row;
}

// Strict CSV, including doubled quotes, embedded commas and multiline notes.
function cells(text: string) {
  const rows: string[][] = [];
  let row: string[] = [], value = '', quoted = false, closed = false;
  text = text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n') + '\n';
  for (let i=0; i<text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[i+1] === '"') { value += c; i++; }
      else { quoted = false; closed = true; }
    } else if (c === ',' || c === '\n') {
      row.push(value.trim());
      value = ''; closed = false;
      if (c === '\n') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else if (c === '"' && !value && !closed) quoted = true;
    else if (closed || c === '"') throw Error('Malformed CSV quoting');
    else value += c;
  }
  if (quoted) throw Error('Unclosed CSV quote');
  return rows;
}

export function parseCSV(text: string, today = indiaToday()): Input[] {
  const [columns, ...rows] = cells(text);
  const kind = kinds.find(k => header(k) === columns?.join(','));
  if (!kind || !rows.length || rows.length > 5000) throw Error('Use one template header and 1-5000 records per file');
  const seen = new Set<string>();
  return rows.map((values,i) => {
    try {
      if (values.length !== columns.length) throw Error('Wrong column count');
      const [isin, period, published] = values;
      const payload = Object.fromEntries(columns.slice(3).map((c,j) => [c,values[j+3]]));
      const r = validate({ isin, kind, period, published, payload },today);
      if (seen.has(keyOf(r))) throw Error('Duplicate ISIN, period and publication date');
      seen.add(keyOf(r));
      return r;
    } catch (e) { throw Error('Record ' + (i+1) + ' ? ' + (e as Error).message); }
  });
}

export function additions(existing: Input[], incoming: Input[]) {
  const index = new Map(existing.map(r => [keyOf(r),r]));
  const venue = new Map<string,string>();
  for (const r of [...existing,...incoming]) {
    if (r.kind !== 'quote') continue;
    if (venue.has(r.isin) && venue.get(r.isin) !== r.payload.exchange)
      throw Error('Use a single exchange per ISIN. Conflict for ' + r.isin);
    venue.set(r.isin,r.payload.exchange);
  }
  return incoming.filter(r => {
    const old = index.get(keyOf(r));
    if (old && Object.keys(r.payload).some(k => old.payload[k] !== r.payload[k]))
      throw Error('Conflicting data for ' + keyOf(r) + '. Verify the filing or supply its revision date.');
    return !old;
  });
}
