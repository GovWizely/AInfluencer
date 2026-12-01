create function public.purge_reply_drafts_on_unsend()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.reply_drafts where conversation_id = old.conversation_id;
  return new;
end;
$$;

revoke execute on function public.purge_reply_drafts_on_unsend() from public, anon, authenticated;

create trigger purge_reply_drafts_on_message_unsend
  after update of is_unsent on public.messages
  for each row when (new.is_unsent and not old.is_unsent)
  execute function public.purge_reply_drafts_on_unsend();
