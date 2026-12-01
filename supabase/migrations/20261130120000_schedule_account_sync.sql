-- Background re-sync state per connected account. Written only by the
-- scheduled sync (secret key); owners read it through the existing select grant.
alter table public.social_accounts
  add column last_synced_at timestamptz,
  add column sync_status text check (sync_status in ('ok', 'rate_limited', 'reconnect', 'failed')),
  add column sync_checked_at timestamptz,
  add column sync_failures integer not null default 0 check (sync_failures >= 0),
  add column next_sync_at timestamptz,
  add column sync_started_at timestamptz;

create index social_accounts_next_sync_at_idx
  on public.social_accounts (next_sync_at nulls first)
  where external_id not like 'demo:%';

-- Leases up to batch_size due accounts so overlapping runs never sync the same
-- account. A lease older than lease_seconds is treated as abandoned.
create function public.claim_account_syncs(batch_size integer, lease_seconds integer default 900)
returns table (id uuid, platform text, external_id text, handle text, sync_failures integer)
language sql
set search_path = ''
as $$
  update public.social_accounts a
  set sync_started_at = now()
  where a.id in (
    select s.id from public.social_accounts s
    where s.external_id not like 'demo:%'
      and s.sync_status is distinct from 'reconnect'
      and (s.next_sync_at is null or s.next_sync_at <= now())
      and (s.sync_started_at is null or s.sync_started_at < now() - make_interval(secs => lease_seconds))
    order by s.next_sync_at nulls first, s.created_at
    limit greatest(batch_size, 0)
    for update skip locked
  )
  returning a.id, a.platform, a.external_id, a.handle, a.sync_failures;
$$;

revoke execute on function public.claim_account_syncs(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_account_syncs(integer, integer) to service_role;

-- New sign-in credentials (a reconnect) resume syncing right away.
create function public.resume_account_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.social_accounts
  set sync_status = null, sync_failures = 0, next_sync_at = null
  where id = new.account_id and sync_status = 'reconnect';
  return null;
end;
$$;

revoke execute on function public.resume_account_sync() from public, anon, authenticated;

create trigger account_credentials_resume_sync
  after insert or update of access_token, refresh_token on public.account_credentials
  for each row execute function public.resume_account_sync();
