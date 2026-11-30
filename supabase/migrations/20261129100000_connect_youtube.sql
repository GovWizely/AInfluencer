create function public.connect_youtube(
  creator_id uuid,
  channel_id text,
  channel_handle text,
  channel_name text,
  subscriber_count integer,
  credential text,
  expiration timestamptz,
  refresh_credential text
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  connected_id uuid;
begin
  insert into public.social_accounts as a (owner_id, platform, external_id, handle, display_name, followers)
  values (creator_id, 'youtube', channel_id, channel_handle, channel_name, subscriber_count)
  on conflict (platform, external_id) do update
    set handle = excluded.handle, display_name = excluded.display_name, followers = excluded.followers
    where a.owner_id = excluded.owner_id
  returning id into connected_id;

  if connected_id is null then
    return null;
  end if;

  insert into public.account_credentials (account_id, access_token, expires_at, refresh_token)
  values (connected_id, credential, expiration, refresh_credential)
  on conflict (account_id) do update
    set access_token = excluded.access_token,
        expires_at = excluded.expires_at,
        refresh_token = excluded.refresh_token;
  return connected_id;
end;
$$;

revoke execute on function public.connect_youtube(uuid, text, text, text, integer, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.connect_youtube(uuid, text, text, text, integer, text, timestamptz, text)
  to service_role;
