begin;
alter table public.stock_prices add column provider_at timestamptz;
alter table public.multibagger_candidates add column market_provider_at timestamptz;
update public.stock_prices set market_cap_category=null where market_cap_cr is null or market_cap_cr<=0;
alter table public.stock_prices add constraint valid_cmp check (cmp>0 and cmp<'Infinity'::numeric) not valid;
commit;
