alter table public.instagram_credentials rename to account_credentials;

alter table public.account_credentials
  rename constraint instagram_credentials_pkey to account_credentials_pkey;

alter table public.account_credentials
  rename constraint instagram_credentials_account_id_fkey to account_credentials_account_id_fkey;

alter table public.account_credentials
  add column refresh_token text,
  alter column expires_at drop not null;

create or replace function public.connect_instagram(
  creator_id uuid,
  instagram_id text,
  instagram_handle text,
  instagram_name text,
  follower_count integer,
  credential text,
  expiration timestamptz
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  connected_id uuid;
begin
  insert into public.social_accounts as a (owner_id, platform, external_id, handle, display_name, followers)
  values (creator_id, 'instagram', instagram_id, instagram_handle, instagram_name, follower_count)
  on conflict (platform, external_id) do update
    set handle = excluded.handle, display_name = excluded.display_name, followers = excluded.followers
    where a.owner_id = excluded.owner_id
  returning id into connected_id;

  if connected_id is null then
    return null;
  end if;

  insert into public.account_credentials (account_id, access_token, expires_at)
  values (connected_id, credential, expiration)
  on conflict (account_id) do update
    set access_token = excluded.access_token, expires_at = excluded.expires_at;
  return connected_id;
end;
$$;
