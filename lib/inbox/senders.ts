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

function username(conversation: Conversation) {
  const handle = conversation.participant_handle
    .trim()
    .replace(/^@/, "")
    .toLowerCase();

  if (
    (conversation.account.platform === "instagram" ||
      conversation.account.platform === "tiktok") &&
    handle &&
    !/\s/.test(handle)
  ) {
    return handle;
  }
}

function externalKey(conversation: Conversation) {
  const { account, participant_external_id: id } = conversation;
  if (!id) return undefined;
  // Facebook sender IDs are scoped to the receiving Page.
  return JSON.stringify([
    account.platform,
    "id",
    account.platform === "facebook" ? account.id : null,
    id,
  ]);
}

function senderKey(
  conversation: Conversation,
  knownHandles: Map<string, string>,
) {
  const id = externalKey(conversation);
  // A known author ID can connect a username to a row whose webhook omitted it.
  const handle = (id && knownHandles.get(id)) || username(conversation);
  if (handle) {
    return JSON.stringify([conversation.account.platform, "handle", handle]);
  }
  if (id) return id;
  // Never merge unrelated people just because their display names match.
  return JSON.stringify(["conversation", conversation.id]);
}

function messageTime(conversation: Conversation) {
  return conversation.last_message_at
    ? Date.parse(conversation.last_message_at)
    : -Infinity;
}

/** Input is in inbox priority order; a sender stays in their highest bucket. */
export function groupConversations(
  conversations: Conversation[],
): SenderGroup[] {
  // Resolve usernames first so grouping doesn't depend on webhook arrival order.
  // Facebook/YouTube labels may only be display names, not unique usernames.
  const knownHandles = new Map<string, string>();
  for (const conversation of conversations) {
    const id = externalKey(conversation);
    const handle = username(conversation);
    if (id && handle) knownHandles.set(id, handle);
  }
  const groups = new Map<string, SenderGroup>();
  for (const conversation of conversations) {
    const key = senderKey(conversation, knownHandles);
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
        messageTime(conversation) > messageTime(group.latest))
    ) {
      group.latest = conversation;
    }
  }
  for (const group of groups.values()) {
    group.conversations.sort((a, b) => messageTime(b) - messageTime(a));
  }
  return [...groups.values()];
}
