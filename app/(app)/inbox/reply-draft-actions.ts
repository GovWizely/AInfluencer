"use server";

import { z } from "zod";

import { getCurrentUser } from "@/lib/auth/session";
import { getConversation } from "@/lib/inbox/queries";
import { getOrGenerateReplyDraft } from "@/lib/inbox/reply-draft-cache";
import { getReplyTarget } from "@/lib/inbox/reply-draft";
import { replyDraftConfig } from "@/lib/inbox/reply-generator.mjs";

export async function suggestReply(
  conversationId: string,
  expectedKey: string,
) {
  const config = replyDraftConfig();
  if (
    !config ||
    !z.uuid().safeParse(conversationId).success ||
    !(await getCurrentUser())
  )
    return null;
  try {
    const conversation = await getConversation(conversationId);
    if (!conversation) return null;
    const target = getReplyTarget(conversation);
    if (!target || target.key !== expectedKey) return null;
    return await getOrGenerateReplyDraft(conversation, target, config);
  } catch {
    console.warn("Could not load suggested reply");
    return null;
  }
}
