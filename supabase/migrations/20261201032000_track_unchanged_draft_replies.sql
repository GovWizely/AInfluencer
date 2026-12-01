alter table public.messages
  add column is_unchanged_draft boolean not null default false;

create function public.mark_unchanged_draft_reply()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.body = new.body and old.is_unchanged_draft then
    new.is_unchanged_draft := true;
  else
    new.is_unchanged_draft := exists (
      select 1 from public.reply_drafts d
      where d.conversation_id = new.conversation_id and d.body = new.body
    );
  end if;
  return new;
end;
$$;

revoke execute on function public.mark_unchanged_draft_reply() from public, anon, authenticated;

create trigger mark_unchanged_draft_reply
  before insert or update of body on public.messages
  for each row when (new.direction = 'outbound')
  execute function public.mark_unchanged_draft_reply();

create or replace function public.recent_creator_style_replies(target_account_id uuid, target_kind text)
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
    and m.direction = 'outbound' and not m.is_unsent and not m.is_unchanged_draft
  order by m.sent_at desc, m.id desc
  limit 8;
$$;
