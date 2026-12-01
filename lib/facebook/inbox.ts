import "server-only";

import { triageInstagramThreads } from "@/lib/instagram/inbox";
import {
  SocialRateLimitError,
  SocialReconnectError,
} from "@/lib/social/errors";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TablesInsert } from "@/lib/supabase/database.types";

import type { Facebook, FacebookComment } from "./meta";

type Account = { id: string; external_id: string };
type CommentRow = Omit<TablesInsert<"messages">, "conversation_id">;

export function commentBody(text: string | null | undefined) {
  return Array.from(text?.trim() || "View this comment on Facebook.")
    .slice(0, 2000)
    .join("");
}

export async function storeFacebookComments(
  conversationId: string,
  comments: CommentRow[],
) {
  if (!comments.length) return;
  const { error } = await createAdminClient()
    .from("messages")
    .upsert(
      comments.map((comment) => ({
        ...comment,
        conversation_id: conversationId,
      })),
      { onConflict: "conversation_id,external_id", ignoreDuplicates: true },
    );
  if (error) throw error;
}

async function storeCommentThread(
  account: Account,
  postId: string,
  comment: FacebookComment,
) {
  const admin = createAdminClient();
  const authorName = comment.from?.name?.trim() || "Facebook user";
  const { data, error } = await admin
    .from("conversations")
    .upsert(
      {
        account_id: account.id,
        external_id: comment.id,
        participant_external_id: comment.from?.id ?? null,
        participant_handle: authorName,
        participant_name: authorName,
        kind: "comment",
        post_id: postId,
      },
      { onConflict: "account_id,external_id" },
    )
    .select("id")
    .single();
  if (error) throw error;

  const items = [comment, ...(comment.comments?.data ?? [])];
  await storeFacebookComments(
    data.id,
    items.map((item) => {
      const outbound = item.from?.id === account.external_id;
      return {
        external_id: item.id,
        direction: outbound ? "outbound" : "inbound",
        sent_by: outbound ? "creator" : "fan",
        body: commentBody(item.message),
        sent_at: new Date(item.created_time).toISOString(),
      };
    }),
  );
  return data.id;
}

export async function importFacebookComments(account: Account, api: Facebook) {
  const admin = createAdminClient();
  let partial = false;
  for await (const post of api.posts(account.external_id)) {
    const { data, error } = await admin
      .from("posts")
      .upsert(
        {
          account_id: account.id,
          external_id: post.id,
          caption: post.message ?? post.story ?? "",
          posted_at: new Date(post.created_time).toISOString(),
          like_count: post.likes?.summary?.total_count ?? 0,
          comment_count: post.comments?.summary?.total_count ?? 0,
        },
        { onConflict: "account_id,external_id" },
      )
      .select("id")
      .single();
    if (error) throw error;
    const comments = await api.comments(post.id).catch((err) => {
      if (
        err instanceof SocialRateLimitError ||
        err instanceof SocialReconnectError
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
  if (partial) throw new Error("Some Facebook comments could not be loaded");
}

const sampleThreads = [
  {
    name: "Maya Chen",
    text: "Loved this post! Are you planning to share the full checklist on your Page?",
  },
  {
    name: "Devon Brooks",
    text: "Thanks for posting these behind-the-scenes details — super helpful.",
  },
  {
    name: "Priya Patel",
    text: "When is the next live Q&A? Would love to join!",
  },
];

export async function seedFacebookSample(ownerId: string, handle: string) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("social_accounts")
    .upsert(
      {
        owner_id: ownerId,
        platform: "facebook",
        external_id: `demo:${ownerId}:facebook:${handle}`,
        handle,
        display_name: handle,
      },
      { onConflict: "platform,external_id" },
    )
    .select("id")
    .single();
  if (error) throw error;

  const now = Date.now();
  const { data: post, error: postError } = await admin
    .from("posts")
    .upsert(
      {
        account_id: data.id,
        external_id: "sample-fb-post",
        caption:
          "I'm pinning the full home-studio checklist on this Page on Friday. First three things: window light, a quiet corner and a quick audio check.",
        posted_at: new Date(now - 86_400_000).toISOString(),
      },
      { onConflict: "account_id,external_id" },
    )
    .select("id")
    .single();
  if (postError) throw postError;
  const stored: string[] = [];
  for (const [index, thread] of sampleThreads.entries()) {
    const { data: conversation, error: convError } = await admin
      .from("conversations")
      .upsert(
        {
          account_id: data.id,
          external_id: `sample-fb-comment-${index}`,
          participant_handle: thread.name,
          participant_name: thread.name,
          kind: "comment",
          post_id: post.id,
        },
        { onConflict: "account_id,external_id" },
      )
      .select("id")
      .single();
    if (convError) throw convError;
    await storeFacebookComments(conversation.id, [
      {
        external_id: `sample-fb-comment-${index}`,
        body: thread.text,
        direction: "inbound",
        sent_by: "fan",
        sent_at: new Date(now - (index + 1) * 3_600_000).toISOString(),
      },
    ]);
    stored.push(conversation.id);
  }
  await triageInstagramThreads(stored, {});
  return data.id;
}
