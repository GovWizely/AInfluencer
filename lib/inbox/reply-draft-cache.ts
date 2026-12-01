import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

import {
  getConversation,
  getRecentCreatorReplies,
  getRecentPostCaptions,
} from "./queries";
import { getReplyTarget } from "./reply-draft";
import {
  generateReplyDraft,
  type replyDraftConfig,
} from "./reply-generator.mjs";

const retryMs = 60_000;

export async function getOrGenerateReplyDraft(
  conversation: NonNullable<Awaited<ReturnType<typeof getConversation>>>,
  target: NonNullable<ReturnType<typeof getReplyTarget>>,
  config: NonNullable<ReturnType<typeof replyDraftConfig>>,
) {
  const admin = createAdminClient();
  const key = { conversation_id: conversation.id, target_key: target.key };
  const existing = await admin
    .from("reply_drafts")
    .select("requested_at, finished_at, body")
    .match(key)
    .maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data?.body) return { body: existing.data.body };

  const now = Date.now();
  if (existing.data && now - Date.parse(existing.data.requested_at) < retryMs)
    return existing.data.finished_at ? null : { pending: true as const };
  const requestedAt = new Date(now).toISOString();
  const claim = existing.data
    ? await admin
        .from("reply_drafts")
        .update({ requested_at: requestedAt, finished_at: null })
        .match(key)
        .eq("requested_at", existing.data.requested_at)
        .is("body", null)
        .select("target_key")
        .maybeSingle()
    : await admin
        .from("reply_drafts")
        .upsert(
          { ...key, requested_at: requestedAt },
          { onConflict: "conversation_id,target_key", ignoreDuplicates: true },
        )
        .select("target_key")
        .maybeSingle();
  if (claim.error) throw claim.error;
  if (!claim.data) return { pending: true as const };

  let body: string | null = null;
  try {
    // Recheck after claiming so a snapshot taken before an unsend can't
    // create a draft after the database has already purged the old cache.
    const current = await getConversation(conversation.id);
    const latest = current && getReplyTarget(current);
    if (current && latest && latest.key === target.key) {
      const [style, captions] = await Promise.all([
        getRecentCreatorReplies(current.account.id, current.kind),
        getRecentPostCaptions(current.account.id),
      ]);
      const posts = [
        ...new Set([current.post?.caption ?? "", ...captions]),
      ].filter(Boolean);
      ({ body } = await generateReplyDraft(
        { ...latest, style, posts, category: current.category },
        config,
      ));
    }
  } catch {
    console.warn("Suggested reply generation unavailable");
  }
  const saved = await admin
    .from("reply_drafts")
    .update({ body, finished_at: new Date().toISOString() })
    .match(key)
    .eq("requested_at", requestedAt)
    .select("body")
    .maybeSingle();
  if (saved.error) throw saved.error;
  return saved.data?.body ? { body: saved.data.body } : null;
}
