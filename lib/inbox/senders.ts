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
  participant: Conversation;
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

function handleKey(conversation: Conversation) {
  const handle = username(conversation);
  return handle
    ? JSON.stringify([conversation.account.platform, "handle", handle])
    : undefined;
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
  // Stable author IDs win. A handle can connect ID-less rows only when all
  // known uses agree on the author; usernames can change owners over time.
  const handleOwners = new Map<string, Set<string>>();
  for (const conversation of conversations) {
    const id = externalKey(conversation);
    const handle = handleKey(conversation);
    if (id && handle) {
      const owners = handleOwners.get(handle) ?? new Set<string>();
      owners.add(id);
      handleOwners.set(handle, owners);
    }
  }
  function senderKey(conversation: Conversation) {
    const id = externalKey(conversation);
    if (id) return id;
    const handle = handleKey(conversation);
    if (handle) {
      const owners = handleOwners.get(handle);
      if (!owners?.size) return handle;
      if (owners.size === 1) return [...owners][0];
    }
    // An ambiguous username or non-unique display name cannot identify a fan.
    return JSON.stringify(["conversation", conversation.id]);
  }
  const groups = new Map<string, SenderGroup>();
  for (const conversation of conversations) {
    const key = senderKey(conversation);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        category: conversation.category,
        latest: conversation,
        participant: conversation,
        conversations: [],
        unreadCount: 0,
      };
      groups.set(key, group);
    }
    group.conversations.push(conversation);
    // Keep a usable sender label even if the newest webhook omitted the name.
    const quality = (c: Conversation) =>
      username(c) ? 2 : c.participant_name ? 1 : 0;
    if (
      quality(conversation) > quality(group.participant) ||
      (quality(conversation) === quality(group.participant) &&
        messageTime(conversation) > messageTime(group.participant))
    )
      group.participant = conversation;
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
