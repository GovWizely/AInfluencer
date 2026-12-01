import type { InboxCategory } from "./categories.mjs";
import { isUnread } from "./format";
import type { listConversations } from "./queries";

export type Conversation = Awaited<
  ReturnType<typeof listConversations>
>[number];

export type SenderGroup = {
  key: string;
  category: InboxCategory | null;
  latest: Conversation;
  conversations: Conversation[];
  unreadCount: number;
};

function senderKey(conversation: Conversation) {
  const { account, participant_external_id: id } = conversation;
  const handle = conversation.participant_handle
    .trim()
    .replace(/^@/, "")
    .toLowerCase();

  // Instagram and TikTok usernames identify a sender across our accounts.
  // Facebook/YouTube labels may only be display names, not unique usernames.
  if (
    (account.platform === "instagram" || account.platform === "tiktok") &&
    handle &&
    !/\s/.test(handle)
  ) {
    return JSON.stringify([account.platform, "handle", handle]);
  }
  if (id) {
    // Facebook sender IDs are scoped to the receiving Page.
    return JSON.stringify([
      account.platform,
      "id",
      account.platform === "facebook" ? account.id : null,
      id,
    ]);
  }
  // Never merge unrelated people just because their display names match.
  return JSON.stringify(["conversation", conversation.id]);
}

/** Input is in inbox priority order; a sender stays in their highest bucket. */
export function groupConversations(
  conversations: Conversation[],
): SenderGroup[] {
  const groups = new Map<string, SenderGroup>();
  for (const conversation of conversations) {
    const key = senderKey(conversation);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        category: conversation.category,
        latest: conversation,
        conversations: [],
        unreadCount: 0,
      };
      groups.set(key, group);
    }
    group.conversations.push(conversation);
    if (isUnread(conversation)) group.unreadCount++;
    // A mixed sender belongs outside Spam; don't surface its spam preview there.
    const latestIsSpam = group.latest.category === "spam";
    const nextIsSpam = conversation.category === "spam";
    if (
      (latestIsSpam && !nextIsSpam) ||
      (latestIsSpam === nextIsSpam &&
        (conversation.last_message_at ?? "") >
          (group.latest.last_message_at ?? ""))
    ) {
      group.latest = conversation;
    }
  }
  for (const group of groups.values()) {
    group.conversations.sort((a, b) =>
      (b.last_message_at ?? "").localeCompare(a.last_message_at ?? ""),
    );
  }
  return [...groups.values()];
}
