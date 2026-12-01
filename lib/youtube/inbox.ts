import "server-only";

import { triageConfig } from "@/lib/inbox/triage-config.mjs";
import { triageConversation } from "@/lib/inbox/triage.mjs";
import {
  readAccountCredentials,
  saveAccountCredentials,
} from "@/lib/social/credentials";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TablesInsert } from "@/lib/supabase/database.types";

import type { YouTubeConfig } from "./config";
import {
  refreshAccess,
  youtube,
  YouTubeReconnectError,
  type YouTubeComment,
} from "./google";

type Account = { id: string; external_id: string };
type CommentRow = Omit<TablesInsert<"messages">, "conversation_id">;
type Thread = {
  external_id: string;
  participant_external_id?: string;
  participant_handle: string;
  participant_name: string;
  comments: CommentRow[];
};

const triageConcurrency = 5;

export function commentRow(
  comment: YouTubeComment,
  channelId: string,
): CommentRow {
  const outbound = comment.snippet.authorChannelId?.value === channelId;
  return {
    external_id: comment.id,
    direction: outbound ? "outbound" : "inbound",
    sent_by: outbound ? "creator" : "fan",
    sent_at: comment.snippet.publishedAt,
    source_updated_at: comment.snippet.updatedAt ?? comment.snippet.publishedAt,
    body: Array.from(
      comment.snippet.textOriginal?.trim() ||
        comment.snippet.textDisplay?.trim() ||
        "View this comment on YouTube.",
    )
      .slice(0, 2000)
      .join(""),
  };
}

export async function storeYouTubeComments(
  conversationId: string,
  comments: CommentRow[],
) {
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

async function storeThreads(
  accountId: string,
  threads: Thread[],
  config?: ReturnType<typeof triageConfig>,
) {
  if (!threads.length) return;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("conversations")
    .upsert(
      threads.map((thread) => ({
        external_id: thread.external_id,
        participant_external_id: thread.participant_external_id ?? null,
        participant_handle: thread.participant_handle,
        participant_name: thread.participant_name,
        account_id: accountId,
        kind: "comment",
      })),
      { onConflict: "account_id,external_id" },
    )
    .select("id, external_id");
  if (error) throw error;
  const comments = new Map(
    threads.map((thread) => [thread.external_id, thread.comments]),
  );
  const stored = await admin.rpc("store_youtube_comments", {
    comments: data.flatMap(({ id, external_id }) =>
      (comments.get(external_id) ?? []).map((comment) => ({
        ...comment,
        conversation_id: id,
      })),
    ),
  });
  if (stored.error) throw stored.error;

  for (let i = 0; i < data.length; i += triageConcurrency) {
    await Promise.all(
      data.slice(i, i + triageConcurrency).map(async ({ id }) => {
        try {
          await triageConversation(admin, id, config);
        } catch {
          console.error("YouTube conversation could not be sorted");
        }
      }),
    );
  }
}

export async function importYouTubeComments(
  account: Account,
  api: ReturnType<typeof youtube>,
) {
  const threads = await api.threads(account.external_id);
  await storeThreads(
    account.id,
    threads.map(({ snippet, replies }) => {
      const top = snippet.topLevelComment;
      const displayName =
        top.snippet.authorDisplayName?.trim() || "YouTube viewer";
      return {
        external_id: top.id,
        participant_external_id: top.snippet.authorChannelId?.value,
        participant_handle: displayName.replace(/^@/, ""),
        participant_name: displayName,
        comments: [top, ...(replies?.comments ?? [])].map((comment) =>
          commentRow(comment, account.external_id),
        ),
      };
    }),
    triageConfig(),
  );
}

export async function youtubeForAccount(
  accountId: string,
  config: YouTubeConfig,
) {
  const current = await readAccountCredentials(accountId);
  if (!current?.refreshToken) throw new YouTubeReconnectError();
  if (current.expiresAt && Date.parse(current.expiresAt) > Date.now() + 60_000)
    return youtube(current.accessToken);
  const { accessToken, expiresAt } = await refreshAccess(
    config,
    current.refreshToken,
  );
  await saveAccountCredentials(
    accountId,
    { accessToken, expiresAt, refreshToken: current.refreshToken },
    current.expiresAt,
  );
  return youtube(accessToken);
}

const sampleThreads = [
  {
    author: "framebyframe",
    name: "Ari",
    text: "That lighting tip at 2:14 made such a difference! Could you show your setup in the next video?",
  },
  {
    author: "weekendmaker",
    name: "Jordan",
    text: "I tried this after watching the video and it worked. Thanks for explaining each step!",
  },
  {
    author: "curiouscuts",
    name: "Sam",
    text: "Would you make a follow-up for beginners? I'd love to see how you got started.",
  },
];

export async function seedYouTubeSample(ownerId: string, handle: string) {
  const { data, error } = await createAdminClient()
    .from("social_accounts")
    .upsert(
      {
        owner_id: ownerId,
        platform: "youtube",
        external_id: `demo:${ownerId}:youtube:${handle}`,
        handle,
        display_name: handle,
      },
      { onConflict: "platform,external_id" },
    )
    .select("id")
    .single();
  if (error) throw error;

  const now = Date.now();
  await storeThreads(
    data.id,
    sampleThreads.map(({ author, name, text }, index) => ({
      external_id: `sample-comment-${index}`,
      participant_external_id: `demo:youtube:${author}`,
      participant_handle: author,
      participant_name: name,
      comments: [
        {
          external_id: `sample-comment-${index}`,
          body: text,
          direction: "inbound",
          sent_by: "fan",
          sent_at: new Date(now - (index + 1) * 3_600_000).toISOString(),
        },
      ],
    })),
  );
  return data.id;
}
