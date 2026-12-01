import "server-only";

import { createClient } from "@/lib/supabase/server";

import type { InboxCategory } from "./categories.mjs";

export const platforms = [
  "instagram",
  "tiktok",
  "youtube",
  "facebook",
] as const;
export type Platform = (typeof platforms)[number];

// All reads go through the signed-in user's client, so RLS limits results
// to accounts they own.

export async function listAccounts() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("social_accounts")
    .select("id, handle, display_name, followers, external_id, platform")
    .order("followers", { ascending: false });
  if (error) throw new Error(`Failed to load accounts: ${error.message}`);
  return data;
}

export async function listConversations({
  accountId,
  platform,
  category,
}: {
  accountId?: string;
  platform?: Platform;
  category?: InboxCategory | "unsorted";
} = {}) {
  const supabase = await createClient();

  async function fetchConversations(
    filter: InboxCategory | "unsorted" | "categorized",
  ) {
    let query = supabase
      .from("conversations")
      .select(
        "id, kind, participant_handle, participant_name, participant_external_id, last_message_at, last_inbound_at, last_message_preview, read_at, category, account:social_accounts!inner(id, handle, platform)",
      )
      .order("triage_rank")
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .order("id")
      .limit(200);
    if (accountId) query = query.eq("account_id", accountId);
    if (platform) query = query.eq("account.platform", platform);
    if (filter === "unsorted") query = query.is("category", null);
    else if (filter === "categorized")
      query = query.not("category", "is", null);
    else query = query.eq("category", filter);
    const { data, error } = await query;
    if (error)
      throw new Error(`Failed to load conversations: ${error.message}`);
    return data;
  }

  if (category) return fetchConversations(category);

  const [categorized, unsorted] = await Promise.all([
    fetchConversations("categorized"),
    fetchConversations("unsorted"),
  ]);
  const categorizedIds = new Set(categorized.map(({ id }) => id));
  const uncategorized = unsorted.filter(({ id }) => !categorizedIds.has(id));
  const firstSpam = categorized.findIndex(
    (thread) => thread.category === "spam",
  );
  if (firstSpam === -1) return [...categorized, ...uncategorized];
  return [
    ...categorized.slice(0, firstSpam),
    ...uncategorized,
    ...categorized.slice(firstSpam),
  ];
}

export async function getConversation(id: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("conversations")
    .select(
      "id, external_id, kind, participant_handle, participant_name, last_inbound_at, read_at, category, triage_reason, post:posts(caption), account:social_accounts!inner(id, handle, display_name, external_id, platform), messages(id, external_id, direction, sent_by, body, sent_at, is_unsent)",
    )
    .eq("id", id)
    .order("sent_at", { referencedTable: "messages", ascending: false })
    .order("id", { referencedTable: "messages", ascending: false })
    .limit(100, { referencedTable: "messages" })
    .maybeSingle();
  if (error) throw new Error(`Failed to load conversation: ${error.message}`);
  return data && { ...data, messages: data.messages.toReversed() };
}

export async function getRecentCreatorReplies(accountId: string, kind: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("recent_creator_style_replies", {
    target_account_id: accountId,
    target_kind: kind,
  });
  if (error) {
    console.warn("Could not load reply style examples", { code: error.code });
    return [];
  }
  return data.map(({ body }) => body);
}

export async function getRecentPostCaptions(accountId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("posts")
    .select("caption")
    .eq("account_id", accountId)
    .neq("caption", "")
    .order("posted_at", { ascending: false })
    .limit(4);
  return data?.map(({ caption }) => caption) ?? [];
}

export async function getStoredReplyDraft(
  conversationId: string,
  targetKey: string,
) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("reply_drafts")
    .select("body")
    .match({ conversation_id: conversationId, target_key: targetKey })
    .maybeSingle();
  return data?.body ?? "";
}
