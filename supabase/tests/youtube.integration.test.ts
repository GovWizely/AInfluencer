import { afterAll, expect, it, vi } from "vitest";

import { listAccounts, listConversations } from "@/lib/inbox/queries";
import { triageConversation } from "@/lib/inbox/triage.mjs";
import {
  readAccountCredentials,
  saveAccountCredentials,
} from "@/lib/social/credentials";
import { youtube, type YouTubeComment } from "@/lib/youtube/google";
import { importYouTubeComments, seedYouTubeSample } from "@/lib/youtube/inbox";
import type { Database } from "@/lib/supabase/database.types";

import { admin, createUser, deleteUser, uniqueEmail } from "./helpers";

const createClient = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/inbox/triage-config.mjs", () => ({ triageConfig: () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));

const users: string[] = [];
async function newUser(label: string) {
  const result = await createUser(uniqueEmail(label));
  users.push(result.user.id);
  return result;
}
afterAll(() => Promise.all(users.map(deleteUser)));

async function commentAccount() {
  const { user } = await newUser("youtube-import");
  const { data } = await admin
    .from("social_accounts")
    .insert({
      owner_id: user.id,
      platform: "youtube",
      external_id: user.id,
      handle: "video.studio",
    })
    .select("id, external_id")
    .single()
    .throwOnError();
  return data;
}

function commentApi(
  topLevelComment: YouTubeComment,
  comments: YouTubeComment[] = [],
) {
  return {
    ...youtube("unused"),
    threads: async () => [
      { snippet: { topLevelComment }, replies: { comments } },
    ],
  };
}

it("updates stored YouTube comment text only from a newer source version", async () => {
  const account = await commentAccount();
  const publishedAt = "2026-11-25T12:00:00Z";
  const original = {
    id: "original",
    snippet: { textOriginal: "Original", publishedAt },
  };
  const edited = {
    ...original,
    snippet: {
      ...original.snippet,
      textOriginal: "Edited",
      updatedAt: "2026-11-25T13:00:00Z",
    },
  };
  for (const comment of [original, edited, original]) {
    await importYouTubeComments(account, commentApi(comment));
  }
  const { data } = await admin
    .from("conversations")
    .select("last_message_preview, messages(body, sent_at)")
    .eq("account_id", account.id)
    .single()
    .throwOnError();
  expect(data.last_message_preview).toBe("Edited");
  expect(data.messages).toHaveLength(1);
  expect(data.messages[0].body).toBe("Edited");
  expect(Date.parse(data.messages[0].sent_at)).toBe(Date.parse(publishedAt));
});

it("reclassifies an imported YouTube thread when a viewer edits a comment", async () => {
  const account = await commentAccount();
  const original = {
    id: "top",
    snippet: {
      textOriginal: "Thanks for the video!",
      publishedAt: "2026-11-25T12:00:00Z",
    },
  };
  const category = async () => {
    const { data } = await admin
      .from("conversations")
      .select("category, triage_pending")
      .eq("account_id", account.id)
      .single()
      .throwOnError();
    return data;
  };
  await importYouTubeComments(account, commentApi(original));
  expect(await category()).toEqual({
    category: "low_priority",
    triage_pending: false,
  });

  await importYouTubeComments(
    account,
    commentApi({
      ...original,
      snippet: {
        ...original.snippet,
        textOriginal: "Could we discuss a paid partnership?",
        updatedAt: "2026-11-25T13:00:00Z",
      },
    }),
  );
  expect(await category()).toEqual({
    category: "sales_lead",
    triage_pending: false,
  });
});

it("makes a late-arriving YouTube reply unread without marking edits or duplicates unread", async () => {
  const account = await commentAccount();
  const readAt = "2026-11-25T14:00:00Z";
  const top = {
    id: "top",
    snippet: {
      textOriginal: "First comment",
      publishedAt: "2026-11-25T12:00:00Z",
    },
  };
  const viewerReply = {
    id: "late",
    snippet: { textOriginal: "Follow-up", publishedAt: "2026-11-25T13:00:00Z" },
  };
  const creatorReply = {
    id: "creator",
    snippet: {
      textOriginal: "My reply",
      publishedAt: "2026-11-25T15:00:00Z",
      authorChannelId: { value: account.external_id },
    },
  };
  const latest = () =>
    admin
      .from("conversations")
      .select("last_inbound_at, read_at")
      .eq("account_id", account.id)
      .single()
      .throwOnError();
  const markRead = () =>
    admin
      .from("conversations")
      .update({ read_at: readAt })
      .eq("account_id", account.id)
      .throwOnError();

  await importYouTubeComments(account, commentApi(top));
  await markRead();
  const withReplies = commentApi(top, [viewerReply, creatorReply]);
  await importYouTubeComments(account, withReplies);
  const { data: unread } = await latest();
  expect(unread.read_at).toBeNull();
  expect(Date.parse(unread.last_inbound_at)).toBeLessThan(Date.parse(readAt));

  await markRead();
  const edited = {
    ...viewerReply,
    snippet: {
      ...viewerReply.snippet,
      textOriginal: "Edited",
      updatedAt: "2026-11-25T19:00:00Z",
    },
  };
  await importYouTubeComments(account, commentApi(top, [edited, creatorReply]));
  const { data: read } = await latest();
  expect(Date.parse(read.read_at)).toBe(Date.parse(readAt));
});

it("seeds sample comments once, scopes them to the creator, and filters them in the unified inbox", async () => {
  const owner = await newUser("youtube-sample");
  const { data: instagram } = await admin
    .from("social_accounts")
    .insert({
      owner_id: owner.user.id,
      platform: "instagram",
      external_id: owner.user.id,
      handle: "ig",
    })
    .select("id")
    .single()
    .throwOnError();
  const { data: dm } = await admin
    .from("conversations")
    .insert({
      account_id: instagram.id,
      external_id: "instagram-dm",
      participant_handle: "viewer",
    })
    .select("id")
    .single()
    .throwOnError();
  await admin
    .from("messages")
    .insert({
      conversation_id: dm.id,
      body: "Thanks for the post!",
      direction: "inbound",
      sent_by: "fan",
    })
    .throwOnError();
  await triageConversation(admin, dm.id);

  const accountId = await seedYouTubeSample(owner.user.id, "video.studio");
  expect(await seedYouTubeSample(owner.user.id, "video.studio")).toBe(
    accountId,
  );
  const secondAccount = await seedYouTubeSample(owner.user.id, "other.studio");
  createClient.mockResolvedValue(owner.client);
  expect((await listAccounts()).map(({ platform }) => platform).sort()).toEqual(
    ["instagram", "youtube", "youtube"],
  );
  const filters = {
    accountId,
    platform: "youtube",
    category: "low_priority",
  } as const;
  const comments = await listConversations(filters);
  expect(comments).toHaveLength(3);
  expect(
    comments.every(
      ({ account }) =>
        account.id === accountId && account.platform === "youtube",
    ),
  ).toBe(true);
  expect(await listConversations({ platform: "youtube" })).toHaveLength(6);
  expect(
    await listConversations({
      accountId: secondAccount,
      platform: "instagram",
    }),
  ).toEqual([]);
  const lowPriority = await listConversations({ category: "low_priority" });
  expect(lowPriority).toHaveLength(7);
  expect(lowPriority.some(({ id }) => id === dm.id)).toBe(true);
  expect(await listConversations({ ...filters, category: "spam" })).toEqual([]);
  expect(comments[0].last_message_preview).toContain("lighting tip");
  const { error } = await owner.client.from("messages").insert({
    conversation_id: comments[0].id,
    body: "Thanks!",
    direction: "outbound",
    sent_by: "creator",
  });
  expect(error).toBeNull();

  const stranger = await newUser("youtube-stranger");
  createClient.mockResolvedValue(stranger.client);
  expect(await listConversations(filters)).toEqual([]);
});

it("keeps credentials server-only and rejects reconnects from a different creator", async () => {
  const owner = await newUser("youtube-owner");
  const stranger = await newUser("youtube-other");
  const params: Database["public"]["Functions"]["connect_youtube"]["Args"] = {
    creator_id: owner.user.id,
    channel_id: owner.user.id,
    channel_handle: "video.studio",
    channel_name: "Video Studio",
    subscriber_count: 100,
    credential: "sample-access-token",
    expiration: "2030-01-01T00:00:00.000Z",
    refresh_credential: "sample-refresh-token",
  };
  const { data: id } = await admin
    .rpc("connect_youtube", params)
    .throwOnError();
  expect(id).toBeTruthy();
  const other = await admin
    .rpc("connect_youtube", { ...params, creator_id: stranger.user.id })
    .throwOnError();
  expect(other.data).toBeNull();
  expect(
    (await owner.client.rpc("connect_youtube", params)).error,
  ).not.toBeNull();
  expect(
    (await owner.client.from("account_credentials").select("refresh_token"))
      .error,
  ).not.toBeNull();
  const { data } = await admin
    .from("account_credentials")
    .select("access_token, refresh_token")
    .eq("account_id", id)
    .single()
    .throwOnError();
  expect(data).toEqual({
    access_token: params.credential,
    refresh_token: params.refresh_credential,
  });
  const original = await readAccountCredentials(id);
  expect(original?.accessToken).toBe(params.credential);
  const renewed = {
    accessToken: "renewed-access-token",
    refreshToken: params.refresh_credential,
    expiresAt: "2030-01-01T01:00:00+00:00",
  };
  await saveAccountCredentials(id, renewed, "2029-01-01T00:00:00+00:00");
  expect(await readAccountCredentials(id)).toEqual(original);
  await saveAccountCredentials(id, renewed, original?.expiresAt);
  expect(await readAccountCredentials(id)).toEqual(renewed);
});
