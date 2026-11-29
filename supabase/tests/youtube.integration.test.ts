import { afterAll, expect, it, vi } from "vitest";

import { listAccounts, listConversations } from "@/lib/inbox/queries";
import {
  readAccountCredentials,
  saveAccountCredentials,
} from "@/lib/social/credentials";
import { seedYouTubeSample } from "@/lib/youtube/inbox";
import type { Database } from "@/lib/supabase/database.types";

import { admin, createUser, deleteUser, uniqueEmail } from "./helpers";

const createClient = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));

const users: string[] = [];
async function newUser(label: string) {
  const result = await createUser(uniqueEmail(label));
  users.push(result.user.id);
  return result;
}
afterAll(() => Promise.all(users.map(deleteUser)));

it("seeds sample comments once, scopes them to the creator, and filters them in the unified inbox", async () => {
  const owner = await newUser("youtube-sample");
  await admin
    .from("social_accounts")
    .insert({
      owner_id: owner.user.id,
      platform: "instagram",
      external_id: owner.user.id,
      handle: "ig",
    })
    .throwOnError();

  const accountId = await seedYouTubeSample(owner.user.id, "video.studio");
  expect(await seedYouTubeSample(owner.user.id, "video.studio")).toBe(
    accountId,
  );
  const secondAccount = await seedYouTubeSample(owner.user.id, "other.studio");
  createClient.mockResolvedValue(owner.client);
  expect((await listAccounts()).map(({ platform }) => platform).sort()).toEqual(
    ["instagram", "youtube", "youtube"],
  );
  const comments = await listConversations(accountId, "youtube");
  expect(comments).toHaveLength(3);
  expect(
    comments.every(
      ({ account }) =>
        account.id === accountId && account.platform === "youtube",
    ),
  ).toBe(true);
  expect(await listConversations(undefined, "youtube")).toHaveLength(6);
  expect(await listConversations(secondAccount, "instagram")).toEqual([]);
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
  expect(await listConversations(accountId, "youtube")).toEqual([]);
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
