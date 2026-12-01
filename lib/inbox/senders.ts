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
  // Social sender IDs are recipient-scoped; YouTube channel IDs are global.
  return JSON.stringify([
    account.platform,
    "id",
    account.platform === "youtube" ? null : account.id,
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
  // A username can link recipient-scoped IDs across accounts, unless we have
  // evidence it changed owners: distinct author IDs within the SAME account.
  const handleOwners = new Map<string, Map<string, Set<string>>>();
  for (const conversation of conversations) {
    const id = externalKey(conversation);
    const handle = handleKey(conversation);
    if (id && handle) {
      const accounts =
        handleOwners.get(handle) ?? new Map<string, Set<string>>();
      const owners = accounts.get(conversation.account.id) ?? new Set<string>();
      owners.add(id);
      accounts.set(conversation.account.id, owners);
      handleOwners.set(handle, accounts);
    }
  }
  function senderAliases(conversation: Conversation) {
    const id = externalKey(conversation);
    const handle = handleKey(conversation);
    const ambiguous =
      handle &&
      [...(handleOwners.get(handle)?.values() ?? [])].some(
        (owners) => owners.size > 1,
      );
    const keys = [id, !ambiguous && handle].filter(
      (key): key is string => !!key,
    );
    return keys.length
      ? keys
      : [JSON.stringify(["conversation", conversation.id])];
  }
  const aliases = new Map<string, string>();
  function resolve(key: string): string {
    const parent = aliases.get(key);
    if (!parent) return key;
    const root = resolve(parent);
    aliases.set(key, root);
    return root;
  }
  for (const conversation of conversations) {
    const [first, ...rest] = senderAliases(conversation);
    const root = resolve(first);
    for (const key of rest) {
      const other = resolve(key);
      if (root !== other) aliases.set(other, root);
    }
  }
  const groups = new Map<string, SenderGroup>();
  for (const conversation of conversations) {
    const key = resolve(senderAliases(conversation)[0]);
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
