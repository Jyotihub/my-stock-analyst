begin;
alter table public.stock_recommendations add column entry_policy jsonb;
create or replace function public.market_targets(owner_id uuid) returns jsonb
language sql stable set search_path='' as $$
  with symbols as (
    select symbol,exchange from public.watchlists where user_id=owner_id
    union select symbol,exchange from public.portfolio_holdings where user_id=owner_id and total_quantity>0
  )
  select coalesce(jsonb_agg(jsonb_build_object('symbol',s.symbol,'exchange',s.exchange,
    'isin',p.isin,'instrument_key',p.instrument_key,'enabled',w.alert_on_buy_zone,
    'preferred',w.preferred_buy_price,'strong',w.strong_buy_price,
    'report',to_jsonb(r))), '[]'::jsonb)
  from symbols s left join public.stock_prices p using(symbol,exchange)
  left join public.watchlists w on w.user_id=owner_id and w.symbol=s.symbol and w.exchange=s.exchange
  left join lateral (
    select attractive_buy_zone_low,attractive_buy_zone_high,strong_buy_zone_low,strong_buy_zone_high,
      fair_value_estimate,verdict,entry_policy from public.stock_recommendations
    where user_id=owner_id and symbol=s.symbol and exchange=s.exchange
      and created_at<=now() and created_at>now()-interval '90 days' order by created_at desc limit 1
  ) r on true where public.matches_portal_owner(owner_id)
$$;

commit;
