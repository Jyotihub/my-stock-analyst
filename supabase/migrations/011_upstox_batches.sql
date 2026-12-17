begin;

-- Owner-readable snapshots. Only authenticated server handlers write results.
create table public.finder_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 90),
  target integer not null check (target in (10,20)),
  symbols jsonb not null check (jsonb_typeof(symbols)='array' and jsonb_array_length(symbols) between 1 and 50),
  results jsonb not null default '{}' check (jsonb_typeof(results)='object'),
  processed integer not null default 0 check (processed between 0 and 50),
  status text not null default 'queued' check (status in ('queued','running','paused','completed')),
  message text,
  worker uuid,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index finder_batch_history on public.finder_batches(user_id,created_at desc);
create unique index finder_one_worker on public.finder_batches(user_id) where status='running';
alter table public.finder_batches enable row level security;
revoke all on public.finder_batches from public, anon, authenticated;
grant select on public.finder_batches to authenticated;
grant select,insert,update on public.finder_batches to service_role;
create policy finder_batch_read on public.finder_batches for select to authenticated
  using (public.is_authorized_owner(user_id));

-- Reclaim interrupted workers. The replacement UUID fences late writes.
create function public.claim_finder_batch(p_user uuid,p_batch uuid,p_worker uuid,p_retry boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not public.matches_portal_owner(p_user) or p_worker is null then
    raise exception 'Forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,1));
  update public.finder_batches set status='paused',worker=null,message='Worker expired. Resume to continue.'
    where user_id=p_user and status='running' and updated_at < now()-interval '3 minutes';
  if exists(select from public.finder_batches where user_id=p_user and status='running') then
    return false;
  end if;
  update public.finder_batches b set status='running',worker=p_worker,message=null,updated_at=now(),
    processed=case when p_retry then (select count(*) from jsonb_each(b.results) where not (value ? 'error')) else processed end,
    results=case when p_retry then coalesce((select jsonb_object_agg(key,value)
      from jsonb_each(b.results) where not (value ? 'error')), '{}'::jsonb) else b.results end
    where user_id=p_user and id=p_batch and (status in ('queued','paused')
      or (status='completed' and p_retry and exists(select from jsonb_each(b.results) where value ? 'error')));
  return found;
end $$;
revoke all on function public.claim_finder_batch from public,anon,authenticated;
grant execute on function public.claim_finder_batch to service_role;
commit;
