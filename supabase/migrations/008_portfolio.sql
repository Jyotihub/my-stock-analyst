begin;
alter table public.portfolio_holdings alter column market_cap_category drop default;
alter table public.stock_transactions add column ledger_order bigint;
with ranked as (
  select id, row_number() over (order by created_at, id) as n from public.stock_transactions
)
update public.stock_transactions t set ledger_order=r.n from ranked r where t.id=r.id;
alter table public.stock_transactions alter column ledger_order set not null;
alter table public.stock_transactions alter column ledger_order add generated always as identity;
select setval(pg_get_serial_sequence('public.stock_transactions','ledger_order'),
  coalesce(max(ledger_order),0)+1, false) from public.stock_transactions;
create unique index ledger_replay on public.stock_transactions(holding_id,transaction_date,ledger_order);

-- Preserve whole-holding deletion (including its cascading ledger deletion).
revoke all on public.stock_transactions, public.portfolio_holdings from public, anon, authenticated;
grant select on public.stock_transactions to authenticated;
grant select, delete on public.portfolio_holdings to authenticated;

create function public.reconcile_holding(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  h public.portfolio_holdings;
  t public.stock_transactions;
  units numeric := 0;
  basis numeric := 0;
  fees numeric := 0;
  realized numeric := 0;
  dividends numeric := 0;
  sold numeric;
begin
  select * into strict h from public.portfolio_holdings where id=p_id for update;
  for t in select * from public.stock_transactions where holding_id=p_id
           order by transaction_date,ledger_order loop
    if (t.user_id,t.symbol,t.exchange) <> (h.user_id,h.symbol,h.exchange)
       or not (t.quantity >= 0 and t.quantity < 'Infinity'::numeric
          and t.price_per_share >= 0 and t.price_per_share < 'Infinity'::numeric
          and t.brokerage_charges >= 0 and t.brokerage_charges < 'Infinity'::numeric)
       or (t.transaction_type <> 'SPLIT' and (t.quantity=0 or t.split_ratio_numerator is not null or t.split_ratio_denominator is not null))
       or (t.transaction_type in ('BUY','SELL','RIGHTS','DIVIDEND') and t.price_per_share=0)
       or (t.transaction_type in ('BONUS','SPLIT') and t.price_per_share<>0)
       or (t.transaction_type in ('BONUS','SPLIT','DIVIDEND') and t.brokerage_charges<>0) then
      raise exception 'Invalid ledger entry %', t.id;
    end if;
    fees := fees + t.brokerage_charges;
    case t.transaction_type
      when 'BUY','RIGHTS' then
        units := units + t.quantity;
        basis := basis + t.quantity*t.price_per_share + t.brokerage_charges;
      when 'SELL' then
        if t.quantity > units then raise exception 'Sale exceeds shares held on %',t.transaction_date; end if;
        sold := case when units=t.quantity then basis else basis*t.quantity/units end;
        realized := realized + t.quantity*t.price_per_share - t.brokerage_charges - sold;
        basis := basis - sold;
        units := units - t.quantity;
      when 'DIVIDEND' then
        if t.quantity > units then raise exception 'Dividend exceeds eligible shares'; end if;
        dividends := dividends + t.quantity*t.price_per_share;
      when 'BONUS' then
        if units=0 then raise exception 'Bonus requires shares'; end if;
        units := units+t.quantity;
      when 'SPLIT' then
        if units=0 or t.quantity<>0 or coalesce(t.split_ratio_numerator,0)<=0
           or coalesce(t.split_ratio_denominator,0)<=0
           or t.split_ratio_numerator >= 'Infinity'::numeric or t.split_ratio_denominator >= 'Infinity'::numeric
           or t.split_ratio_numerator=t.split_ratio_denominator then raise exception 'Invalid split'; end if;
        units := round(units*t.split_ratio_numerator/t.split_ratio_denominator,4);
        if units=0 then raise exception 'Split below quantity precision'; end if;
    end case;
  end loop;
  if not found then raise exception 'Missing ledger'; end if;
  update public.portfolio_holdings set total_quantity=units, total_invested=basis,
    average_buy_price=coalesce(basis/nullif(units,0),0), total_brokerage=fees,
    realized_pnl=realized, dividends_received=dividends, updated_at=now(),
    status=case when units=0 then 'CLOSED' else 'ACTIVE' end where id=p_id;
end $$;
revoke all on function public.reconcile_holding(uuid) from public, anon, authenticated, service_role;

create function public.record_transaction(
  p_symbol text, p_exchange text, p_type text, p_date date,
  p_quantity numeric, p_price numeric, p_fee numeric,
  p_num numeric default null, p_den numeric default null,
  p_company text default null, p_category text default null, p_notes text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  ticker text := upper(trim(p_symbol));
  hid uuid;
begin
  if not public.is_authorized_owner(owner_id) then raise exception 'Forbidden' using errcode='42501'; end if;
  if ticker !~ '^[A-Z0-9&-]{1,25}$' or not isfinite(p_date)
     or p_date > (now() at time zone 'Asia/Kolkata')::date
     or round(p_quantity,4)<>p_quantity or round(p_price,4)<>p_price
     or round(p_fee,2)<>p_fee or round(p_num,2)<>p_num or round(p_den,2)<>p_den then
    raise exception 'Invalid ticker, date or decimal precision';
  end if;
  insert into public.portfolio_holdings(user_id,symbol,exchange,company_name,investment_category,investment_thesis)
    values(owner_id,ticker,p_exchange,coalesce(nullif(trim(p_company),''),ticker),coalesce(p_category,'Core Compounder'),p_notes)
    on conflict (user_id,symbol,exchange) do nothing returning id into hid;
  if hid is null then
    select id into strict hid from public.portfolio_holdings
      where user_id=owner_id and symbol=ticker and exchange=p_exchange for update;
    if not exists(select from public.stock_transactions where holding_id=hid) then
      raise exception 'Missing ledger. Reconcile holding first';
    end if;
  end if;
  insert into public.stock_transactions(user_id,holding_id,symbol,exchange,transaction_type,transaction_date,
    quantity,price_per_share,brokerage_charges,split_ratio_numerator,split_ratio_denominator,notes)
    values(owner_id,hid,ticker,p_exchange,p_type,p_date,p_quantity,p_price,p_fee,p_num,p_den,p_notes);
  perform public.reconcile_holding(hid);
  return hid;
end $$;
revoke all on function public.record_transaction from public, anon, service_role;
grant execute on function public.record_transaction to authenticated;
commit;
