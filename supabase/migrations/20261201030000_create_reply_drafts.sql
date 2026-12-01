create table public.reply_drafts (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  target_key text not null,
  requested_at timestamptz not null default now(),
  finished_at timestamptz,
  body text check (octet_length(body) between 1 and 1000),
  primary key (conversation_id, target_key)
);

alter table public.reply_drafts enable row level security;
revoke all on public.reply_drafts from public, anon, authenticated;
grant select on public.reply_drafts to authenticated;
grant all on public.reply_drafts to service_role;

create policy "Creators can read drafts in their conversations"
  on public.reply_drafts for select to authenticated
  using (public.owns_conversation(conversation_id));

create index reply_drafts_sent_text_idx on public.reply_drafts (conversation_id, body)
  where body is not null;

create function public.recent_creator_style_replies(target_account_id uuid, target_kind text)
returns table (body text)
language sql
stable
security invoker
set search_path = ''
as $$
  select m.body
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where c.account_id = target_account_id and c.kind = target_kind
    and m.direction = 'outbound' and not m.is_unsent
    and not exists (
      select 1 from public.reply_drafts d
      where d.conversation_id = m.conversation_id and d.body = m.body
    )
  order by m.sent_at desc, m.id desc
  limit 8;
$$;

revoke execute on function public.recent_creator_style_replies(uuid, text) from public, anon;
grant execute on function public.recent_creator_style_replies(uuid, text) to authenticated;
