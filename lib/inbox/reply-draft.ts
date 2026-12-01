import { createHash } from "node:crypto";

import {
  instagramCommentId,
  isDemoAccount,
  replyWindowOpen,
} from "@/lib/instagram/replies";
import type { Tables } from "../supabase/database.types";
import type { InboxCategory } from "./categories.mjs";

type Message = Pick<
  Tables<"messages">,
  "id" | "direction" | "body" | "is_unsent" | "external_id"
>;

const unavailable =
  /^View this (?:message|comment) on (?:Instagram|Facebook|YouTube|TikTok)\.$/;

export function getReplyTarget(conversation: {
  messages: readonly Message[];
  category: InboxCategory | null;
  kind: string;
  external_id: string;
  last_inbound_at: string | null;
  account: { external_id: string; platform: string };
}) {
  const { messages, category, external_id, kind, account } = conversation;
  const demo = isDemoAccount(account.external_id);
  const comment = kind === "comment";
  if (
    category === "spam" ||
    (!demo && !comment && !replyWindowOpen(conversation.last_inbound_at))
  )
    return null;

  const visible = messages.filter((m) => !m.is_unsent);
  // Public replies go to the original comment, not to a nested reply.
  if (comment && visible.some((m) => m.direction === "outbound")) return null;
  const originalId =
    account.platform === "instagram"
      ? (instagramCommentId(external_id) ?? external_id)
      : external_id;
  const target = comment
    ? (visible.find((m) => m.external_id === originalId) ??
      (demo ? messages[0] : undefined))
    : visible.at(-1);
  if (
    target?.direction !== "inbound" ||
    target.is_unsent ||
    !target.body.trim() ||
    unavailable.test(target.body.trim())
  )
    return null;
  const history = comment
    ? []
    : visible
        .slice(-6, -1)
        .filter((m) => !unavailable.test(m.body))
        .map((m) => ({
          author: m.direction === "outbound" ? "creator" : "fan",
          text: m.body,
        }));
  return {
    key: createHash("sha256")
      .update(JSON.stringify(["reply-v1", target.id, target.body, history]))
      .digest("hex"),
    latest: target.body,
    comment,
    history,
  };
}
