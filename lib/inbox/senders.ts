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

function senderAliases(conversation: Conversation) {
  const id = externalKey(conversation);
  const handle = username(conversation);
  const aliases = [
    id,
    handle && JSON.stringify([conversation.account.platform, "handle", handle]),
  ].filter((alias): alias is string => !!alias);
  if (aliases.length) return aliases;
  // Never merge unrelated people just because their display names match.
  return [JSON.stringify(["conversation", conversation.id])];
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
  // Link all known IDs and usernames, including old usernames, before grouping.
  // A single preferred handle loses links when a sender renames their account.
  const aliases = new Map<string, string>();
  function resolve(alias: string): string {
    const parent = aliases.get(alias);
    if (!parent) return alias;
    const root = resolve(parent);
    aliases.set(alias, root);
    return root;
  }
  for (const conversation of conversations) {
    const [first, ...rest] = senderAliases(conversation);
    const root = resolve(first);
    for (const alias of rest) {
      const other = resolve(alias);
      if (other !== root) aliases.set(other, root);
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
