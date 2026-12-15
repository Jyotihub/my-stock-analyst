import { age, type Input, type Kind } from './input';

export const strategies = {
  Balanced: { min:500, max:50000, years:5, sales:12, eps:15, roce:15, debt:0.8, cash:0.8 },
  Compounders: { min:5000, max:50000, years:5, sales:15, eps:18, roce:20, debt:0.5, cash:0.9 },
  Emerging: { min:500, max:10000, years:3, sales:20, eps:25, roce:16, debt:0.8, cash:0.75 },
};
export type Strategy = keyof typeof strategies;
export type ScreenOptions = { asOf: string; strategy: Strategy; min?: number; max?: number; liquidity?: number };
export const weights = {
  Business:15, Growth:15, Capital:12, Strength:10, Cash:12, Governance:12,
  Valuation:12, Industry:8, Technical:4,
};
const sum = (xs: number[]) => xs.reduce((a,b) => a+b,0);
const median = (xs: number[]) => {
  const sorted = [...xs].sort((a,b) => a-b);
  return (sorted[Math.floor((xs.length-1)/2)] + sorted[Math.floor(xs.length/2)]) / 2;
};
const ratio = (a: number, b: number) => b > 0 ? a/b : NaN;
const growth = (a: number,b: number,n: number) => a > 0 && b > 0 ? 100*((b/a)**(1/n)-1) : NaN;
const points = (v: number, thresholds: number[]) => thresholds.filter(t => v >= t).length;
const val = (r: Input | undefined, name: string) => r?.payload[name] ? Number(r.payload[name]) : NaN;
const finite = Number.isFinite;

export function snapshot(rows: Input[], asOf: string) {
  const latest = new Map<string,Input>();
  for (const r of rows) {
    if (r.published > asOf) continue;
    const key = [r.isin,r.kind,r.period].join('/');
    if ((latest.get(key)?.published ?? '') < r.published) latest.set(key,r);
  }
  return [...latest.values()].sort((a,b) => a.period.localeCompare(b.period) || a.kind.localeCompare(b.kind));
}

function analyse(rows: Input[], options: ScreenOptions) {
  const {asOf, strategy} = options;
  const limits = strategies[strategy];
  const by = (kind: Kind) => rows.filter(r => r.kind === kind);
  const annual = by('annual').slice(-6);
  const quotes = by('quote');
  const quarters = by('quarter').slice(-12);
  const review = by('review').at(-1);
  const quote = quotes.at(-1);
  const last = annual.at(-1);
  const q = quote?.payload;
  const isin = rows[0].isin;
  const price = val(quote,'price');
  const cap = price * val(quote,'shares_cr');
  const reasons: string[] = [];
  const missing: string[] = [];
  const flags: string[] = [];
  const n = limits.years;
  const window = annual.slice(-n-1);
  const periods = window.slice(1);
  const history = window.length === n+1 && periods.every((r,i) => {
    const days = age(window[i].period,r.period);
    return days >= 350 && days <= 380;
  });
  const series = (k: string) => periods.map(r => val(r,k));
  const total = (k: string) => sum(series(k));
  const now = (k: string) => val(last,k);
  const prior = (k: string) => val(annual.at(-2),k);
  const sales = !history ? NaN : growth(val(window[0],'sales'), now('sales'), n);
  const eps = !history ? NaN : growth(val(window[0],'eps'), now('eps'), n);
  const profit = !history ? NaN : growth(val(window[0],'pat'), now('pat'), n);
  const returnOn = (income: string, capital: string) => periods.map((r,i) =>
    100 * ratio(val(r,income),(val(r,capital)+val(window[i],capital))/2));
  const roceSeries = returnOn('ebit','capital');
  const roce = median(roceSeries);
  const roe = median(returnOn('pat','equity'));
  const incremental = 100 * ratio(now('ebit')-val(window[0],'ebit'),now('capital')-val(window[0],'capital'));
  const debt = ratio(now('debt'),now('equity'));
  const coverage = ratio(now('ebit'),now('interest'));
  const cash = ratio(total('cfo'),total('pat'));
  const fcf = total('cfo')-total('capex');
  const pe = ratio(price,now('eps'));
  const fcfYield = 100 * ratio(fcf/n,cap);
  const margin = 100 * ratio(now('ebit'),now('sales'));
  const receivableChange = 365*(ratio(now('receivables'),now('sales'))-ratio(prior('receivables'),prior('sales')));
  const recent = quarters.slice(-5);
  const consecutive = recent.length === 5 && recent.slice(1).every((r,i) => {
    const days = age(recent[i].period,r.period);
    return days >= 75 && days <= 105;
  }) && age(recent[4].period,asOf) <= 160;
  const quarterly = consecutive ? growth(val(recent[0],'sales'),val(recent[4],'sales'),1) : NaN;
  const pledge = val(review,'pledge_pct');
  const audit = review?.payload.audit;
  const freshReview = !!review && age(review.period,asOf) <= 120;
  const freshPrice = !!quote && age(quote.period,asOf) <= 5;
  const freshAnnual = !!last && age(last.period,asOf) <= 480;
  const liquidHistory = quotes.length >= 60 && age(quotes.at(-60)!.period,asOf) <= 110;
  const liquidity = liquidHistory ? median(quotes.slice(-60).map(r => val(r,'traded_cr'))) : NaN;
  const minLiquidity = options.liquidity ?? 2;
  const priceHistory = quotes.slice(-200);
  const trend = priceHistory.length === 200 && age(priceHistory[0].period,quote!.period) < 340
    ? sum(priceHistory.map(r => val(r,'adjusted')))/200 : NaN;
  const start = quotes.at(-61);
  const relative = start && age(start.period,quote!.period) <= 110 ?
    100*(ratio(val(quote,'adjusted'),val(start,'adjusted'))-ratio(val(quote,'benchmark'),val(start,'benchmark'))) : NaN;

  if (!q) missing.push('No exchange quote');
  if (q && q.category !== 'operating') reasons.push('Needs a dedicated sector model');
  if (!history) missing.push('Need ' + (n+1) + ' consecutive annual statements');
  if (!freshAnnual) missing.push('Annual accounts missing or over 480 days old');
  if (!freshPrice) missing.push('Price missing or over five days old');
  if (!freshReview || !audit || audit === 'unknown' || !finite(pledge))
    missing.push('Current audit and pledge review required');
  if (audit === 'blocked') reasons.push('Blocked by governance review');
  if (audit === 'review') missing.push('Unresolved audit concern');
  if (pledge > 10) missing.push('Promoter pledge over 10% requires review');
  if (cap < (options.min ?? limits.min) || cap > (options.max ?? limits.max)) reasons.push('Outside market cap range');
  if (liquidity < minLiquidity) reasons.push('Below traded value minimum');
  if (history) {
    if (![sales,eps,roce,roe,debt,cash,pe].every(finite) || window.some(r => val(r,'capital') <= 0 || val(r,'equity') <= 0))
      missing.push('Non-positive or undefined earnings, capital or ratio base');
    if (sales < limits.sales) reasons.push('Revenue growth below ' + limits.sales + '%');
    if (eps < limits.eps) reasons.push('EPS growth below ' + limits.eps + '%');
    if (roce < limits.roce) reasons.push('Median ROCE below ' + limits.roce + '%');
    if (strategy === 'Emerging' && roceSeries.at(-1)! <= roceSeries[0]) reasons.push('ROCE has not improved');
    if (strategy !== 'Emerging' && roe < (strategy === 'Compounders' ? 18 : 15)) reasons.push('Median ROE below strategy minimum');
    if (debt > limits.debt) reasons.push('Debt/equity above ' + limits.debt);
    if (coverage < 4 || (now('debt') > 0 && !now('interest'))) missing.push('Verify interest cover');
    if (cash < limits.cash || series('cfo').filter(x => x>0).length < n-1) reasons.push('Weak cash conversion or inconsistent CFO');
  }
  if (receivableChange > 20) flags.push('Receivable days rose by more than 20');
  if (pledge > 0) flags.push('Promoter shares pledged');
  if (now('cfo') <= 0) missing.push('Latest operating cash flow is non-positive');
  if (fcf < 0) flags.push('Cumulative free cash flow is negative');
  if (profit - eps > 5) flags.push('Profit growth exceeds EPS growth by over 5 points');
  if (!liquidHistory) missing.push('Need 60 daily quotes within the last 110 days for liquidity');
  if (!consecutive) flags.push('Recent quarterly comparison unavailable');
  if (!finite(relative) || !finite(trend)) flags.push('Incomplete technical history');

  const rating = (k:string) => freshReview ? val(review,k) : NaN;
  const rated = (k:string,max:number) => Math.round((rating(k) || 0)*max/4);
  const peer = rating('peer_pe'), normal = rating('normal_pe');
  const reviewed = ['business','governance','opportunity'].every(k => finite(rating(k)));
  if (!reviewed) missing.push('Complete the evidence ratings');
  if (rating('governance') < 2) missing.push('Low governance rating');
  const scorecard = {
    Business: rated('business',15),
    Growth: points(sales,[8,12,18,25]) + points(eps,[10,15,20,30])
      + points(quarterly - sales,[0,5,10]) + (quarterly>0 ? 2 : 0) + (series('pat').every(v => v>0) ? 2 : 0),
    Capital: points(roce,[10,15,20,25]) + points(incremental,[8,12,18,25]) + points(roe,[15,20])
      + points(ratio(now('sales'),now('capital')),[1,2]),
    Strength: points(-debt,[-1,-0.6,-0.3]) + (now('debt')===0 ? 3 : points(coverage,[4,6,8]))
      + (now('debt')<=prior('debt') ? 2 : 0) + (now('cfo')>now('debt') ? 2 : 0),
    Cash: points(cash,[0.5,0.65,0.8,0.9,1.1]) + points(fcfYield,[0,2,4])
      + (receivableChange<=5 ? 2 : 0) + (series('cfo').every(v => v>0) ? 2 : 0),
    Governance: rated('governance',6) + (freshReview && audit==='clear' ? 3 : 0)
      + (freshReview && pledge===0 ? 3 : 0),
    Valuation: points(ratio(normal,pe),[0.8,1,1.2]) + points(ratio(peer,pe),[0.9,1.1])
      + points(ratio(eps,pe),[0.5,0.75,1]) + points(fcfYield,[1,2,3,5]),
    Industry: rated('opportunity',8),
    Technical: points(relative,[0,5]) + Number(val(quote,'adjusted')>trend) + Number(liquidity>=minLiquidity),
  };
  const score = sum(Object.values(scorecard));
  const confidence = (history ? 25 : 0) + (freshAnnual ? 10 : 0) + (freshPrice ? 10 : 0)
    + (freshReview && reviewed && finite(pledge) && audit !== 'unknown' ? 20 : 0)
    + (consecutive ? 10 : 0) + (finite(peer) && finite(normal) ? 10 : 0)
    + (liquidHistory ? 10 : 0) + (finite(trend) && finite(relative) ? 5 : 0);
  // Higher risk means more unresolved concerns. Scores and coverage are separate.
  const risk = (audit!=='clear' || !freshReview ? 25 : 25-scorecard.Governance*2)
    + (20-scorecard.Strength*2) + (15-scorecard.Valuation)
    + (15-scorecard.Business) + Math.ceil((12-scorecard.Cash)*10/12)
    + (!liquidHistory || liquidity<minLiquidity ? 10 : 0) + (scorecard.Industry < 5 ? 5 : 0);
  if (confidence < 75) missing.push('Evidence coverage below 75');
  const status = reasons.length ? 'Excluded' : missing.length ? 'Verify'
    : risk>45 ? 'Risk review' : score>=85 && confidence>=85 && risk<=30 ? 'Priority'
    : score>=75 && confidence>=80 ? 'Research' : score>=65 ? 'Watchlist' : 'Below threshold';
  return { isin, q, quote, review, last, price, cap, annual, quarters, quotes, scorecard, score, risk,
    confidence, flags, reasons, missing, status, eligible: status==='Priority'||status==='Research',
    metrics: { sales,eps,profit,roce,roe,incremental,margin,debt,coverage,cash,fcf,fcfYield,pe,quarterly,
      liquidity,relative,trend,receivableChange,pledge } };
}
export type Candidate = ReturnType<typeof analyse>;

export function screen(inputs: Input[], options: ScreenOptions) {
  const groups = new Map<string,Input[]>();
  for (const row of snapshot(inputs,options.asOf)) {
    if (!groups.has(row.isin)) groups.set(row.isin,[]);
    groups.get(row.isin)!.push(row);
  }
  return [...groups.values()].map(rows => analyse(rows,options))
    .sort((a,b) => Number(b.eligible)-Number(a.eligible) || b.score-a.score || a.risk-b.risk || a.isin.localeCompare(b.isin));
}

export function scenario(eps: number, price: number, years: number, rate: number, exitPE: number) {
  const target = eps * (1+rate/100)**years * exitPE;
  const multiple = ratio(target,price);
  return { target, multiple, cagr: 100*(multiple**(1/years)-1),
    requiredFor10x: 100*((10*price/(exitPE*eps))**(1/years)-1) };
}
