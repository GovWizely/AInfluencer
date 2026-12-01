import "server-only";

import { triageConfig } from "@/lib/inbox/triage-config.mjs";
import { triageConversation } from "@/lib/inbox/triage.mjs";
import { SocialRateLimitError } from "@/lib/social/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TablesInsert } from "@/lib/supabase/database.types";

import {
  type Instagram,
  type InstagramComment,
  isInstagramPermissionError,
} from "./meta";
import { instagramCommentExternalId, instagramCommentPrefix } from "./replies";

type Account = { id: string; external_id: string; handle?: string };
type Participant = { id?: string; username?: string };
type Message = Omit<TablesInsert<"messages">, "conversation_id">;

const triageConcurrency = 5;

export function messageBody(text: string | null | undefined) {
  return Array.from(text?.trim() || "View this message on Instagram.")
    .slice(0, 2000)
    .join("");
}

export function commentBody(text: string | null | undefined) {
  return Array.from(text?.trim() || "View this comment on Instagram.")
    .slice(0, 2000)
    .join("");
}

async function threadId(
  accountId: string,
  externalId: string,
  participant: Participant,
  comment?: { postId?: string },
) {
  const admin = createAdminClient();
  const metadata = comment ? { kind: "comment", post_id: comment.postId } : {};
  const { data, error } = await admin
    .from("conversations")
    .upsert(
      {
        account_id: accountId,
        external_id: externalId,
        participant_external_id: participant.id ?? null,
        participant_handle: participant.username || "Instagram user",
        ...metadata,
      },
      { onConflict: "account_id,external_id", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (data) return data.id;
  const existing = admin
    .from("conversations")
    .select("id")
    .eq("account_id", accountId)
    .eq("external_id", externalId);
  const result = await existing.single();
  if (result.error) throw result.error;
  if (participant.username) {
    const { error } = await admin
      .from("conversations")
      .update({ participant_handle: participant.username, ...metadata })
      .eq("id", result.data.id);
    if (error) throw error;
  }
  return result.data.id;
}

export async function storeMessages(
  conversationId: string,
  messages: Message[],
) {
  if (!messages.length) return;
  const { error } = await createAdminClient()
    .from("messages")
    .upsert(
      messages.map((message) => ({
        ...message,
        conversation_id: conversationId,
      })),
      { onConflict: "conversation_id,external_id", ignoreDuplicates: true },
    );
  if (error) throw error;
}

function createInstagramTriage(
  config: Parameters<typeof triageConversation>[2] = triageConfig(),
) {
  const admin = createAdminClient();
  return async (id: string) => {
    try {
      await triageConversation(admin, id, config);
    } catch {
      console.error("Instagram conversation could not be sorted");
    }
  };
}

export async function triageInstagramThreads(
  ids: Iterable<string>,
  config?: Parameters<typeof triageConversation>[2],
) {
  const triage = createInstagramTriage(config);
  const threads = Array.from(ids);
  for (let i = 0; i < threads.length; i += triageConcurrency) {
    await Promise.all(threads.slice(i, i + triageConcurrency).map(triage));
  }
}

async function storeThread(
  account: Account,
  thread: string,
  messages: Awaited<ReturnType<Instagram["messages"]>>,
) {
  const participant = messages
    .flatMap((message) => [message.from, ...message.to.data])
    .find((person) => person.id !== account.external_id);
  if (!participant) return;
  const id = await threadId(account.id, thread, participant);
  await storeMessages(
    id,
    messages.map((message) => {
      const inbound = message.from.id === participant.id;
      return {
        external_id: message.id,
        direction: inbound ? "inbound" : "outbound",
        sent_by: inbound ? "fan" : "creator",
        body: messageBody(message.message),
        sent_at: new Date(message.created_time).toISOString(),
      };
    }),
  );
  return id;
}

export async function importFirstMessages(
  account: Account,
  api: Instagram,
  signal: AbortSignal,
) {
  for await (const thread of api.conversations(undefined, signal)) {
    const messages = await api.messages(thread.id, 2, signal);
    signal.throwIfAborted();
    await storeThread(account, thread.id, messages);
    return;
  }
}

export async function importMessages(
  account: Account,
  api: Instagram,
  { maxThreads = Infinity, perThread = 20 } = {},
) {
  let partial = false;
  let threads = 0;
  const triage = createInstagramTriage();
  const waiting: string[] = [];
  const active = new Set<Promise<void>>();

  function startNext() {
    const id = waiting.shift();
    if (!id) return;
    const task = triage(id).finally(() => {
      active.delete(task);
      startNext();
    });
    active.add(task);
  }

  try {
    for await (const thread of api.conversations()) {
      if (threads++ >= maxThreads) break;
      const messages = await api.messages(thread.id, perThread).catch((err) => {
        if (err instanceof SocialRateLimitError) throw err;
        partial = true;
        return [];
      });
      const id = await storeThread(account, thread.id, messages);
      if (id) {
        waiting.push(id);
        if (active.size < triageConcurrency) startNext();
      }
    }
  } finally {
    while (active.size) await Promise.all(active);
  }
  if (partial)
    throw new Error("Some Instagram conversations could not be loaded");
}

export async function storeIncomingMessage(
  account: Account,
  api: Instagram,
  sender: string,
  message: Message,
) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("conversations")
    .select("id")
    .eq("account_id", account.id)
    .eq("participant_external_id", sender)
    .not("external_id", "like", `${instagramCommentPrefix}%`)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (data) {
    await storeMessages(data.id, [message]);
    return data.id;
  }
  for await (const thread of api.conversations(sender)) {
    const participant = await api
      .participant(sender)
      .catch(() => ({ id: sender }));
    const id = await threadId(account.id, thread.id, participant);
    await storeMessages(id, [message]);
    return id;
  }
  throw new Error("Instagram conversation is not available yet");
}

export async function redactUnsentMessage(
  accountId: string,
  participantId: string,
  messageId: string,
) {
  const admin = createAdminClient();
  const threads = await admin
    .from("conversations")
    .select("id")
    .eq("account_id", accountId)
    .eq("participant_external_id", participantId)
    .not("external_id", "like", `${instagramCommentPrefix}%`);
  if (threads.error) throw threads.error;
  if (!threads.data.length) return [];
  const { data, error } = await admin
    .from("messages")
    .update({ body: "This message was unsent on Instagram.", is_unsent: true })
    .in(
      "conversation_id",
      threads.data.map(({ id }) => id),
    )
    .eq("external_id", messageId)
    .select("conversation_id, direction");
  if (error) throw error;
  return data
    .filter((row) => row.direction === "inbound")
    .map((row) => row.conversation_id);
}

function isCreatorComment(
  account: Account,
  authorId?: string,
  authorUsername?: string,
) {
  if (authorId && authorId === account.external_id) return true;
  if (
    account.handle &&
    authorUsername &&
    authorUsername.toLowerCase() === account.handle.toLowerCase()
  )
    return true;
  return false;
}

async function storeCommentThread(
  account: Account,
  postId: string,
  comment: InstagramComment,
) {
  const authorHandle =
    comment.username?.trim() ||
    comment.from?.username?.trim() ||
    "Instagram user";
  const conversationId = await threadId(
    account.id,
    instagramCommentExternalId(comment.id),
    { id: comment.from?.id, username: authorHandle },
    { postId },
  );
  const items = [comment, ...(comment.replies?.data ?? [])];
  await storeMessages(
    conversationId,
    items.map((item) => {
      const itemAuthor = item.username?.trim() || item.from?.username?.trim();
      const outbound = isCreatorComment(account, item.from?.id, itemAuthor);
      return {
        external_id: item.id,
        direction: outbound ? "outbound" : "inbound",
        sent_by: outbound ? "creator" : "fan",
        body: commentBody(item.text),
        sent_at: new Date(item.timestamp).toISOString(),
      };
    }),
  );
  return conversationId;
}

export async function importInstagramComments(
  account: Account,
  api: Instagram,
) {
  const admin = createAdminClient();
  let partial = false;
  for await (const post of api.media()) {
    const { data, error } = await admin
      .from("posts")
      .upsert(
        {
          account_id: account.id,
          external_id: post.id,
          caption: post.caption ?? "",
          posted_at: new Date(post.timestamp).toISOString(),
          like_count: post.like_count ?? 0,
          comment_count: post.comments_count ?? 0,
        },
        { onConflict: "account_id,external_id" },
      )
      .select("id")
      .single();
    if (error) throw error;
    const comments = await api.comments(post.id).catch((err) => {
      if (
        isInstagramPermissionError(err) ||
        err instanceof SocialRateLimitError
      )
        throw err;
      partial = true;
      return [];
    });
    const stored: string[] = [];
    try {
      for (const comment of comments) {
        stored.push(await storeCommentThread(account, data.id, comment));
      }
    } finally {
      if (stored.length) await triageInstagramThreads(stored);
    }
  }
  if (partial) throw new Error("Some Instagram comments could not be loaded");
}

export async function storeIncomingComment(
  account: Account,
  comment: {
    id: string;
    parentId?: string;
    mediaId?: string;
    text?: string;
    authorId?: string;
    authorUsername?: string;
    sentAt: string;
  },
) {
  const externalId = instagramCommentExternalId(comment.parentId || comment.id);
  const admin = createAdminClient();
  const existing = await admin
    .from("conversations")
    .select("id")
    .eq("account_id", account.id)
    .eq("external_id", externalId)
    .maybeSingle();
  if (existing.error) throw existing.error;
  let postId: string | undefined;
  if (!existing.data && comment.mediaId) {
    const post = await admin
      .from("posts")
      .select("id")
      .eq("account_id", account.id)
      .eq("external_id", comment.mediaId)
      .maybeSingle();
    if (post.error) throw post.error;
    postId = post.data?.id;
  }
  const conversationId =
    existing.data?.id ??
    (await threadId(
      account.id,
      externalId,
      {
        id: comment.authorId,
        username: comment.authorUsername?.trim() || "Instagram user",
      },
      { postId },
    ));
  const outbound = isCreatorComment(
    account,
    comment.authorId,
    comment.authorUsername?.trim(),
  );
  await storeMessages(conversationId, [
    {
      external_id: comment.id,
      direction: outbound ? "outbound" : "inbound",
      sent_by: outbound ? "creator" : "fan",
      body: commentBody(comment.text),
      sent_at: comment.sentAt,
    },
  ]);
  return outbound ? null : conversationId;
}
