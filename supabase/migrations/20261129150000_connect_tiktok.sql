alter table public.social_accounts drop constraint social_accounts_platform_check;
alter table public.social_accounts
  add constraint social_accounts_platform_check check (platform in ('instagram', 'tiktok', 'youtube', 'facebook'));

alter table public.conversations
  add column kind text not null default 'message' check (kind in ('message', 'comment')),
  add column post_id uuid references public.posts (id) on delete set null;

create function public.connect_tiktok(
  creator_id uuid,
  tiktok_id text,
  tiktok_handle text,
  tiktok_name text,
  follower_count integer,
  credential text,
  expiration timestamptz,
  renewal text
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  connected_id uuid;
begin
  insert into public.social_accounts as a (owner_id, platform, external_id, handle, display_name, followers)
  values (creator_id, 'tiktok', tiktok_id, tiktok_handle, tiktok_name, follower_count)
  on conflict (platform, external_id) do update
    set handle = excluded.handle, display_name = excluded.display_name, followers = excluded.followers
    where a.owner_id = excluded.owner_id
  returning id into connected_id;

  if connected_id is null then
    return null;
  end if;

  insert into public.account_credentials (account_id, access_token, expires_at, refresh_token)
  values (connected_id, credential, expiration, renewal)
  on conflict (account_id) do update
    set access_token = excluded.access_token,
      expires_at = excluded.expires_at,
      refresh_token = excluded.refresh_token;
  return connected_id;
end;
$$;

revoke execute on function public.connect_tiktok(uuid, text, text, text, integer, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.connect_tiktok(uuid, text, text, text, integer, text, timestamptz, text)
  to service_role;
