update public.conversations c
set kind = 'comment'
from public.social_accounts a
where a.id = c.account_id and a.platform = 'youtube' and c.kind <> 'comment';
