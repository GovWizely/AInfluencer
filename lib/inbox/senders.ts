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
  function senderAliases(conversation: Conversation) {
    const keys = [externalKey(conversation), handleKey(conversation)].filter(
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
  // Validate the ENTIRE alias component, including rename chains: a username
  // may join scoped IDs across accounts, never two IDs within the same account.
  const owners = new Map<string, Map<string, string>>();
  const ambiguous = new Set<string>();
  for (const conversation of conversations) {
    const id = externalKey(conversation);
    if (!id) continue;
    const root = resolve(id);
    const accounts = owners.get(root) ?? new Map<string, string>();
    const previous = accounts.get(conversation.account.id);
    if (previous && previous !== id) ambiguous.add(root);
    accounts.set(conversation.account.id, id);
    owners.set(root, accounts);
  }
  const groups = new Map<string, SenderGroup>();
  for (const conversation of conversations) {
    const root = resolve(senderAliases(conversation)[0]);
    const key = ambiguous.has(root)
      ? (externalKey(conversation) ??
        JSON.stringify(["conversation", conversation.id]))
      : root;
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
