create function public.mark_new_youtube_comments_unread()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations as conversation
  set read_at = null
  from public.social_accounts as account
  where account.id = conversation.account_id
    and account.platform = 'youtube'
    and conversation.read_at is not null
    and exists (
      select 1 from inserted_messages as message
      where message.conversation_id = conversation.id
        and message.direction = 'inbound'
        and message.source_updated_at is not null
    );
  return null;
end;
$$;

revoke execute on function public.mark_new_youtube_comments_unread() from public, anon, authenticated;

create trigger messages_new_youtube_comments_unread
  after insert on public.messages
  referencing new table as inserted_messages
  for each statement execute function public.mark_new_youtube_comments_unread();
