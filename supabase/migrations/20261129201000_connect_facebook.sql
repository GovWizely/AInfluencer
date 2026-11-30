create function public.connect_facebook(
  creator_id uuid,
  page_id text,
  page_handle text,
  page_name text,
  follower_count integer,
  credential text
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  connected_id uuid;
begin
  insert into public.social_accounts as a (owner_id, platform, external_id, handle, display_name, followers)
  values (creator_id, 'facebook', page_id, page_handle, page_name, follower_count)
  on conflict (platform, external_id) do update
    set handle = excluded.handle, display_name = excluded.display_name, followers = excluded.followers
    where a.owner_id = excluded.owner_id
  returning id into connected_id;

  if connected_id is null then
    return null;
  end if;

  insert into public.account_credentials (account_id, access_token, expires_at, refresh_token)
  values (connected_id, credential, null, null)
  on conflict (account_id) do update
    set access_token = excluded.access_token,
        expires_at = null,
        refresh_token = null;
  return connected_id;
end;
$$;

revoke execute on function public.connect_facebook(uuid, text, text, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.connect_facebook(uuid, text, text, text, integer, text)
  to service_role;
