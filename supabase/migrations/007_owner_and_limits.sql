begin;
create table public.portal_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null references public.users(id)
);
create table public.request_limits (
  bucket text primary key,
  hits timestamptz[] not null
);
alter table public.portal_owner enable row level security;
alter table public.request_limits enable row level security;
revoke all on public.portal_owner, public.request_limits from public, anon, authenticated, service_role;

create or replace function public.is_authorized_owner(record_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select from public.portal_owner where user_id = auth.uid() and user_id = record_user_id)
$$;
alter function public.handle_new_auth_user() set search_path = '';
alter policy "Owner access users" on public.users using (public.is_authorized_owner(id)) with check (public.is_authorized_owner(id));
alter policy "Owner access settings" on public.user_settings using (public.is_authorized_owner(user_id)) with check (public.is_authorized_owner(user_id));
alter policy "Authenticated read prices" on public.stock_prices using (public.is_authorized_owner(auth.uid()));
alter policy "Authenticated read fundamentals" on public.stock_fundamentals using (public.is_authorized_owner(auth.uid()));

create function public.matches_portal_owner(p_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select from public.portal_owner where user_id=p_id)
$$;
revoke all on function public.matches_portal_owner(uuid) from public, anon, authenticated;
grant execute on function public.matches_portal_owner(uuid) to service_role;

create function public.consume_request(p_bucket text, p_max integer, p_window_ms integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  recent timestamptz[];
  moment timestamptz;
begin
  if p_bucket is null or length(p_bucket) not between 1 and 160
     or p_max is null or p_max not between 1 and 1000
     or p_window_ms is null or p_window_ms not between 1 and 86400000 then
    raise exception 'Invalid limit';
  end if;
  insert into public.request_limits values (p_bucket, '{}') on conflict do nothing;
  select hits into recent from public.request_limits where bucket=p_bucket for update;
  moment := clock_timestamp();
  recent := array(select t from unnest(recent) t where t > moment - p_window_ms * interval '1 millisecond');
  if cardinality(recent) >= p_max then return false; end if;
  update public.request_limits set hits=array_append(recent,moment) where bucket=p_bucket;
  return true;
end $$;
revoke all on function public.consume_request(text,integer,integer) from public, anon, authenticated;
grant execute on function public.consume_request(text,integer,integer) to service_role;
commit;
