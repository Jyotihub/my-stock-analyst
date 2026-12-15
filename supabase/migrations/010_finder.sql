begin;

-- Revisions are append-only. The publication date determines when a revision
-- can enter an as-of screen. Retain the separate import timestamp for audit.
create table public.finder_inputs (
  user_id uuid not null default auth.uid() references public.users(id) on delete cascade,
  isin text not null check (isin ~ '^IN[A-Z0-9]{9}[0-9]$'),
  kind text not null check (kind in ('annual','quarter','quote','review')),
  period date not null,
  published date not null check (published >= period),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  imported_at timestamptz not null default now(),
  primary key (user_id, isin, kind, period, published)
);
alter table public.finder_inputs enable row level security;
revoke all on public.finder_inputs from public, anon, authenticated;
grant select, insert (isin, kind, period, published, payload) on public.finder_inputs to authenticated;
grant select on public.finder_inputs to service_role;
create policy finder_read on public.finder_inputs for select to authenticated
  using (public.is_authorized_owner(user_id));
create policy finder_append on public.finder_inputs for insert to authenticated
  with check (public.is_authorized_owner(user_id));

create table public.finder_reports (
  user_id uuid not null references public.users(id) on delete cascade,
  isin text not null,
  fingerprint text not null,
  requested_at timestamptz not null default clock_timestamp(),
  report jsonb,
  primary key(user_id, fingerprint, requested_at)
);
create index finder_usage on public.finder_reports(user_id, requested_at desc);
alter table public.finder_reports enable row level security;
revoke all on public.finder_reports from public, anon, authenticated;
grant select on public.finder_reports to authenticated;
grant select, update(report) on public.finder_reports to service_role;
create policy finder_report_read on public.finder_reports for select to authenticated
  using (public.is_authorized_owner(user_id));

-- A failed attempt also consumes a slot. Never silently retry a paid operation.
create function public.reserve_finder_report(p_user uuid, p_isin text, p_hash text, p_limit integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  previous public.finder_reports;
  stamp timestamptz;
begin
  if not public.matches_portal_owner(p_user) or p_hash is null or p_hash !~ '^[0-9a-f]{64}$'
     or p_limit is null or p_limit not between 0 and 100 then
    raise exception 'Invalid reservation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  stamp := clock_timestamp();
  select * into previous from public.finder_reports
    where user_id=p_user and fingerprint=p_hash order by requested_at desc limit 1;
  if previous.report is not null and previous.requested_at > stamp - interval '7 days' then
    return jsonb_build_object('cached',previous.report);
  end if;
  if previous.requested_at > stamp - interval '2 minutes' then
    return '{"busy":true}'::jsonb;
  end if;
  if (select count(*) from public.finder_reports where user_id=p_user and
      requested_at >= date_trunc('month',stamp,'UTC')) >= p_limit then
    return '{"exhausted":true}'::jsonb;
  end if;
  insert into public.finder_reports(user_id,isin,fingerprint,requested_at)
    values(p_user,p_isin,p_hash,stamp);
  return jsonb_build_object('reserved',stamp);
end $$;
revoke all on function public.reserve_finder_report from public, anon, authenticated;
grant execute on function public.reserve_finder_report to service_role;
commit;
