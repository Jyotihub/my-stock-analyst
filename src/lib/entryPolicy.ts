export type Review = {version:2; reasons:string[]; aiVerdict:string; supportFloor?:number};
export type Levels = {
  fair_value_estimate?:number|null; verdict?:string|null; entry_policy?:Review|null;
  attractive_buy_zone_low?:number|null; attractive_buy_zone_high?:number|null;
  strong_buy_zone_low?:number|null; strong_buy_zone_high?:number|null;
};
export function supportsEntry(verdict?:string|null){
  return ['BUY','STRONG BUY','ACCUMULATE'].includes(verdict||'');
}
export function decide(cmp:number,r?:Levels|null,manual?:{preferred:number|null;strong:number|null}){
  const floor=r?.strong_buy_zone_low,base=r?.fair_value_estimate;
  const deep=r?.strong_buy_zone_high,low=r?.attractive_buy_zone_low,high=r?.attractive_buy_zone_high;
  if(!Number.isFinite(cmp)||cmp<=0) return 'Unverified';
  if((floor && cmp<floor)||(base && cmp<base*0.65-0.005)) return 'Deep discount · review';
  if(r?.entry_policy?.supportFloor && cmp<r.entry_policy.supportFloor) return 'Support break · review';
  if(r?.entry_policy?.reasons.length) return 'Review required';
  if(r && !supportsEntry(r.verdict)) return 'Review required';
  if(manual?.preferred||manual?.strong){
    if(manual.strong && cmp<=manual.strong) return 'Strong entry';
    if(manual.preferred && cmp<=manual.preferred) return 'Preferred entry';
    return 'Watching';
  }
  if(!r) return 'Set levels';
  if(r.entry_policy?.version!==2 || !floor||!deep||!low||!high ||
    !(floor>0 && floor<=deep && deep<=low && low<=high)) return 'Review required';
  if(cmp>=floor && cmp<=deep) return 'Strong entry';
  if(cmp>=low && cmp<=high) return 'Preferred entry';
  return 'Watching';
}
