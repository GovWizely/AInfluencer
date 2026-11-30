import "server-only";

import { storeMessages, triageInstagramThreads } from "@/lib/instagram/inbox";
import {
  SocialRateLimitError,
  SocialReconnectError,
} from "@/lib/social/errors";
import {
  readAccountCredentials,
  saveAccountCredentials,
} from "@/lib/social/credentials";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  refreshCredential,
  tiktok,
  type TikTok,
  type TikTokComment,
} from "./api";
import type { TikTokConfig } from "./config";

type Account = { id: string; external_id: string };

const renewalMarginMs = 5 * 60_000;

export function commentBody(text: string | null | undefined) {
  return Array.from(text?.trim() || "View this comment on TikTok.")
    .slice(0, 2000)
    .join("");
}

export async function tiktokSession(config: TikTokConfig, account: Account) {
  const credential = await readAccountCredentials(account.id);
  if (!credential) throw new SocialReconnectError("TikTok isn't connected");
  if (
    credential.expiresAt &&
    Date.parse(credential.expiresAt) - Date.now() > renewalMarginMs
  )
    return tiktok(credential.accessToken, account.external_id);
  if (!credential.refreshToken)
    throw new SocialReconnectError("TikTok sign-in has expired");
  const renewed = await refreshCredential(config, credential.refreshToken);
  await saveAccountCredentials(account.id, {
    accessToken: renewed.token,
    refreshToken: renewed.refreshToken,
    expiresAt: renewed.expiresAt,
  });
  return tiktok(renewed.token, account.external_id);
}

async function storeComment(
  account: Account,
  postId: string,
  comment: TikTokComment,
) {
  const thread = [comment, ...(comment.reply_list ?? [])];
  const fan = thread.find((entry) => !entry.owner) ?? comment;
  const { data, error } = await createAdminClient()
    .from("conversations")
    .upsert(
      {
        account_id: account.id,
        external_id: comment.comment_id,
        participant_external_id: fan.unique_identifier ?? null,
        participant_handle: fan.username || "TikTok user",
        participant_name: fan.display_name || null,
        kind: "comment",
        post_id: postId,
      },
      { onConflict: "account_id,external_id" },
    )
    .select("id")
    .single();
  if (error) throw error;
  await storeMessages(
    data.id,
    thread.map((entry) => ({
      external_id: entry.comment_id,
      direction: entry.owner ? "outbound" : "inbound",
      sent_by: entry.owner ? "creator" : "fan",
      body: commentBody(
        entry.owner || !entry.username || entry.username === fan.username
          ? entry.text
          : `@${entry.username}: ${entry.text}`,
      ),
      sent_at: new Date(entry.create_time * 1000).toISOString(),
    })),
  );
  return data.id;
}

export async function importComments(
  account: Account,
  api: TikTok,
  signal?: AbortSignal,
) {
  const admin = createAdminClient();
  let partial = false;
  const sorting: Promise<void>[] = [];
  try {
    for await (const video of api.videos()) {
      signal?.throwIfAborted();
      const { data, error } = await admin
        .from("posts")
        .upsert(
          {
            account_id: account.id,
            external_id: video.item_id,
            caption: video.caption ?? "",
            posted_at: new Date(
              (video.create_time ?? Date.now() / 1000) * 1000,
            ).toISOString(),
            like_count: video.likes ?? 0,
            comment_count: video.comments ?? 0,
          },
          { onConflict: "account_id,external_id" },
        )
        .select("id")
        .single();
      if (error) throw error;
      const stored: string[] = [];
      try {
        for await (const comment of api.comments(video.item_id)) {
          signal?.throwIfAborted();
          if (
            !comment.owner ||
            comment.reply_list?.some((reply) => !reply.owner)
          )
            stored.push(await storeComment(account, data.id, comment));
        }
      } catch (failure) {
        if (
          signal?.aborted ||
          failure instanceof SocialRateLimitError ||
          failure instanceof SocialReconnectError
        )
          throw failure;
        partial = true;
      } finally {
        if (stored.length) sorting.push(triageInstagramThreads(stored));
      }
    }
  } finally {
    await Promise.all(sorting);
  }
  if (partial) throw new Error("Some TikTok comments could not be loaded");
}
