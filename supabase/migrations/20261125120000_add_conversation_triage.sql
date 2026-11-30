create type public.inbox_category as enum ('sales_lead', 'follow_up', 'low_priority', 'spam');

alter table public.messages
  add column is_unsent boolean not null default false;

update public.messages m
set is_unsent = true
from public.conversations c
where c.id = m.conversation_id
  and c.participant_external_id is not null
  and m.external_id is not null
  and m.body = 'This message was unsent on Instagram.';

alter table public.conversations
  add column category public.inbox_category,
  add column triage_confidence double precision check (triage_confidence between 0 and 1),
  add column triage_reason text,
  add column triaged_at timestamptz,
  add column triage_source text check (triage_source in ('auto', 'manual')),
  add column triage_revision integer not null default 0,
  add column triaged_revision integer not null default -1,
  add column triage_pending boolean generated always as (
    triage_source is distinct from 'manual' and triage_revision <> triaged_revision
  ) stored,
  add column triage_rank integer generated always as (
    case category
      when 'sales_lead' then 0
      when 'follow_up' then 1
      when 'low_priority' then 2
      when 'spam' then 4
      else 3
    end
  ) stored;

create index conversations_inbox_triage_idx
  on public.conversations (account_id, triage_rank, last_message_at desc nulls last, id);
create index conversations_pending_triage_idx
  on public.conversations (id) where triage_pending;

create function public.invalidate_conversation_triage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and
     (new.conversation_id, new.direction, new.body, new.sent_at, new.is_unsent) is not distinct from
     (old.conversation_id, old.direction, old.body, old.sent_at, old.is_unsent) then
    return null;
  end if;

  update public.conversations
  set triage_revision = triage_revision + 1
  where triage_source is distinct from 'manual'
    and (
      (tg_op <> 'DELETE' and new.direction = 'inbound' and id = new.conversation_id)
      or (tg_op <> 'INSERT' and old.direction = 'inbound' and id = old.conversation_id)
    );
  return null;
end;
$$;

revoke execute on function public.invalidate_conversation_triage() from public, anon, authenticated;

create trigger messages_invalidate_conversation_triage
  after insert or update or delete on public.messages
  for each row execute function public.invalidate_conversation_triage();

create function public.move_inbox_conversation(
  target_conversation_id uuid,
  target_category public.inbox_category
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations
  set category = target_category,
      triage_source = 'manual',
      triage_reason = 'You moved this conversation here.',
      triage_confidence = null,
      triaged_at = now()
  where id = target_conversation_id
    and target_category is not null
    and public.owns_account(account_id);
  return found;
end;
$$;

revoke execute on function public.move_inbox_conversation(uuid, public.inbox_category) from public, anon;
grant execute on function public.move_inbox_conversation(uuid, public.inbox_category) to authenticated;
