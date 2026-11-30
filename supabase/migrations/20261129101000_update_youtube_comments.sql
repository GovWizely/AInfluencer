alter table public.messages add column source_updated_at timestamptz;

create function public.store_youtube_comments(comments jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into public.messages as existing
    (conversation_id, external_id, direction, sent_by, body, sent_at, source_updated_at)
  select
    comment.conversation_id, comment.external_id, comment.direction, comment.sent_by,
    comment.body, comment.sent_at, comment.source_updated_at
  from jsonb_to_recordset(comments) as comment(
    conversation_id uuid, external_id text, direction text, sent_by text,
    body text, sent_at timestamptz, source_updated_at timestamptz
  )
  on conflict (conversation_id, external_id) do update
    set body = excluded.body,
        source_updated_at = excluded.source_updated_at
    where excluded.source_updated_at is not null
      and (existing.source_updated_at is null or existing.source_updated_at < excluded.source_updated_at);
$$;

revoke execute on function public.store_youtube_comments(jsonb) from public, anon, authenticated;
grant execute on function public.store_youtube_comments(jsonb) to service_role;
