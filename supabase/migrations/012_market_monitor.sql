begin;
alter table public.user_settings alter column primary_market_provider set default 'upstox',
  alter column fallback_market_provider drop default;
update public.user_settings set fallback_market_provider=primary_market_provider, primary_market_provider='upstox'
where primary_market_provider in ('eodhd','indianapi');
alter table public.stock_prices add column isin text, add column instrument_key text;
alter table public.notifications add column market_event text unique;
create table public.market_usage (
  id uuid primary key default gen_random_uuid(), called_at timestamptz default now(),
  endpoint text not null, status int
);
create index market_calls on public.market_usage(called_at);
create table public.market_monitor (
  id boolean primary key default true check(id), lease uuid, until_at timestamptz,
  checked_at timestamptz, health text, expected int, received int
);
insert into public.market_monitor(id) values(true);
alter table public.market_usage enable row level security;
alter table public.market_monitor enable row level security;
revoke all on public.market_usage,public.market_monitor from public,anon,authenticated;
grant select,update,insert,delete on public.market_usage,public.market_monitor to service_role;

create function public.reserve_upstox(endpoint text) returns uuid
language plpgsql security definer set search_path='' as $$
declare receipt uuid;
begin
  if not public.consume_request('upstox:second',25,1000)
    or not public.consume_request('upstox:minute',250,60000)
    or not public.consume_request('upstox:half-hour',1000,1800000) then return null; end if;
  insert into public.market_usage(endpoint) values($1) returning id into receipt;
  return receipt;
end $$;

create function public.market_targets(owner_id uuid) returns jsonb
language sql stable set search_path='' as $$
  with symbols as (
    select symbol,exchange from public.watchlists where user_id=owner_id
    union select symbol,exchange from public.portfolio_holdings where user_id=owner_id and total_quantity>0
  )
  select coalesce(jsonb_agg(jsonb_build_object('symbol',s.symbol,'exchange',s.exchange,
    'isin',p.isin,'instrument_key',p.instrument_key,'enabled',w.alert_on_buy_zone,
    'preferred',w.preferred_buy_price,'strong',w.strong_buy_price,
    'dynamic',r.attractive_buy_zone_high,'deep',r.strong_buy_zone_high)), '[]'::jsonb)
  from symbols s left join public.stock_prices p using(symbol,exchange)
  left join public.watchlists w on w.user_id=owner_id and w.symbol=s.symbol and w.exchange=s.exchange
  left join lateral (
    select attractive_buy_zone_high,strong_buy_zone_high from public.stock_recommendations
    where user_id=owner_id and symbol=s.symbol and exchange=s.exchange
      and created_at>now()-interval '90 days' order by created_at desc limit 1
  ) r on true where public.matches_portal_owner(owner_id)
$$;

create function public.keep_market_identity() returns trigger language plpgsql set search_path='' as $$
begin
  if old.instrument_key is not null and new.instrument_key is not null
    and old.instrument_key<>new.instrument_key then return null; end if;
  if old.provider_at is not null and (new.provider_at is null or new.provider_at<old.provider_at)
    then return null; end if;
  new.instrument_key:=coalesce(new.instrument_key,old.instrument_key);
  new.isin:=coalesce(new.isin,old.isin);
  if new.data_source='Upstox' then
    new.sector:=old.sector;
    new.market_cap_category:=old.market_cap_category;
    new.market_cap_cr:=old.market_cap_cr;
    new.week_52_high:=old.week_52_high;
    new.week_52_low:=old.week_52_low;
  end if;
  return new;
end $$;
create trigger protect_market_cache before update on public.stock_prices
for each row execute function public.keep_market_identity();
revoke all on function public.reserve_upstox(text),public.market_targets(uuid),public.keep_market_identity() from public,anon,authenticated;
grant execute on function public.reserve_upstox(text),public.market_targets(uuid) to service_role;
commit;
