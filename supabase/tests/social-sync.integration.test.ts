import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { admin, createUser, deleteUser, uniqueEmail } from "./helpers";
import {
  readAccountCredentials,
  saveAccountCredentials,
} from "@/lib/social/credentials";
import {
  SocialRateLimitError,
  SocialReconnectError,
} from "@/lib/social/errors";
import { recordSyncOutcome, syncAccount } from "@/lib/social/sync";

const { importMessages, importInstagramComments, refreshAccessToken } =
  vi.hoisted(() => ({
    importMessages: vi.fn(),
    importInstagramComments: vi.fn(),
    refreshAccessToken: vi.fn(),
  }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin }));
vi.mock("@/lib/instagram/config", () => ({
  instagramConfig: () => ({ version: "v27.0" }),
}));
vi.mock("@/lib/instagram/inbox", () => ({
  importMessages,
  importInstagramComments,
}));
vi.mock("@/lib/instagram/meta", async (original) => ({
  ...(await original<typeof import("@/lib/instagram/meta")>()),
  instagram: (_config: unknown, token: string) => ({ token }),
  refreshAccessToken,
}));

const day = 24 * 60 * 60_000;
let ownerId: string;
let ownerClient: Awaited<ReturnType<typeof createUser>>["client"];

async function connect(external_id = randomUUID()) {
  const { data, error } = await admin
    .from("social_accounts")
    .insert({
      owner_id: ownerId,
      platform: "instagram",
      external_id,
      handle: "studio",
    })
    .select("id, platform, external_id, handle, sync_failures")
    .single();
  if (error) throw error;
  return data;
}

async function state(id: string) {
  const { data, error } = await admin
    .from("social_accounts")
    .select(
      "last_synced_at, sync_status, sync_failures, next_sync_at, sync_started_at",
    )
    .eq("id", id)
    .single();
  if (error) throw error;
  return data;
}

async function claimAll() {
  const { data, error } = await admin.rpc("claim_account_syncs", {
    batch_size: 1000,
  });
  if (error) throw error;
  // Release accounts other test files own so their runs are unaffected.
  await admin
    .from("social_accounts")
    .update({ sync_started_at: null })
    .in(
      "id",
      data
        .filter((row: { id: string }) => !ours.has(row.id))
        .map((row: { id: string }) => row.id),
    );
  return data.map((row: { id: string }) => row.id);
}

const ours = new Set<string>();

beforeAll(async () => {
  const { user, client } = await createUser(uniqueEmail("sync"));
  ownerId = user.id;
  ownerClient = client;
});

afterAll(async () => {
  await deleteUser(ownerId);
});

describe("scheduled account sync", () => {
  it("leases each due account to one run and skips demo and expired accounts", async () => {
    const due = await connect();
    const demo = await connect(`demo:${randomUUID()}`);
    const expired = await connect();
    const later = await connect();
    for (const account of [due, demo, expired, later]) ours.add(account.id);
    await admin
      .from("social_accounts")
      .update({ sync_status: "reconnect" })
      .eq("id", expired.id);
    await admin
      .from("social_accounts")
      .update({ next_sync_at: new Date(Date.now() + day).toISOString() })
      .eq("id", later.id);

    const first = await claimAll();
    expect(first).toContain(due.id);
    expect(first).not.toContain(demo.id);
    expect(first).not.toContain(expired.id);
    expect(first).not.toContain(later.id);
    expect((await claimAll()).includes(due.id)).toBe(false);

    await recordSyncOutcome(due, { status: "ok" });
    expect((await state(due.id)).sync_started_at).toBeNull();
  });

  it("keeps the RPC away from signed-in users", async () => {
    const { error } = await ownerClient.rpc("claim_account_syncs", {
      batch_size: 1,
    });
    expect(error).not.toBeNull();
  });

  it("renews an Instagram sign-in before importing", async () => {
    const account = await connect();
    ours.add(account.id);
    const expiresAt = new Date(Date.now() + 5 * day).toISOString();
    const renewedAt = new Date(Date.now() + 60 * day).toISOString();
    await saveAccountCredentials(account.id, {
      accessToken: "old-token",
      expiresAt,
    });
    refreshAccessToken.mockResolvedValueOnce({
      token: "new-token",
      expiresAt: renewedAt,
    });

    const outcome = await syncAccount(account);
    await recordSyncOutcome(account, outcome);

    expect(outcome).toEqual({ status: "ok" });
    expect(refreshAccessToken).toHaveBeenCalledWith("old-token");
    expect(importMessages).toHaveBeenCalledWith(
      account,
      { token: "new-token" },
      { maxThreads: 25, perThread: 5 },
    );
    expect(importInstagramComments).toHaveBeenCalled();
    expect(await readAccountCredentials(account.id)).toMatchObject({
      accessToken: "new-token",
    });
    const synced = await state(account.id);
    expect(synced.sync_status).toBe("ok");
    expect(synced.last_synced_at).not.toBeNull();
    // Owners see their own sync status.
    const { data } = await ownerClient
      .from("social_accounts")
      .select("sync_status, last_synced_at")
      .eq("id", account.id)
      .single();
    expect(data?.sync_status).toBe("ok");
  });

  it("waits out rate limits and keeps the last successful sync", async () => {
    const account = await connect();
    ours.add(account.id);
    await saveAccountCredentials(account.id, {
      accessToken: "token",
      expiresAt: new Date(Date.now() + 50 * day).toISOString(),
    });
    await recordSyncOutcome(account, { status: "ok" });
    const lastSynced = (await state(account.id)).last_synced_at;
    importMessages.mockRejectedValueOnce(
      new SocialRateLimitError(2 * 60 * 60_000),
    );

    const outcome = await syncAccount(account);
    await recordSyncOutcome(account, outcome);

    const limited = await state(account.id);
    expect(limited.sync_status).toBe("rate_limited");
    expect(limited.sync_failures).toBe(1);
    expect(limited.last_synced_at).toBe(lastSynced);
    expect(Date.parse(limited.next_sync_at!)).toBeGreaterThan(
      Date.now() + 110 * 60_000,
    );
  });

  it("retries instead of parking when the sign-in changes mid-sync", async () => {
    const account = await connect();
    ours.add(account.id);
    const expiresAt = new Date(Date.now() + 50 * day).toISOString();
    await saveAccountCredentials(account.id, {
      accessToken: "revoked",
      expiresAt,
    });
    importMessages.mockImplementationOnce(async () => {
      await saveAccountCredentials(account.id, {
        accessToken: "reconnected",
        expiresAt,
      });
      throw new SocialReconnectError();
    });

    const outcome = await syncAccount(account);
    await recordSyncOutcome(account, outcome);

    expect(outcome).toEqual({ status: "failed" });
    expect((await state(account.id)).next_sync_at).not.toBeNull();
  });

  it("still catches up messages when comments are denied", async () => {
    const account = await connect();
    ours.add(account.id);
    await saveAccountCredentials(account.id, {
      accessToken: "token",
      expiresAt: new Date(Date.now() + 50 * day).toISOString(),
    });
    importMessages.mockClear();
    importInstagramComments.mockRejectedValueOnce(new SocialReconnectError());

    expect(await syncAccount(account)).toEqual({ status: "reconnect" });
    expect(importMessages).toHaveBeenCalledOnce();

    importMessages.mockClear();
    importInstagramComments.mockRejectedValueOnce(
      new SocialRateLimitError(60_000),
    );
    expect(await syncAccount(account)).toEqual({
      status: "rate_limited",
      retryAfterMs: 60_000,
    });
    expect(importMessages).not.toHaveBeenCalled();
  });

  it("stops at expired sign-ins and resumes after reconnecting", async () => {
    const account = await connect();
    ours.add(account.id);
    await saveAccountCredentials(account.id, {
      accessToken: "token",
      expiresAt: new Date(Date.now() - day).toISOString(),
    });

    const outcome = await syncAccount(account);
    await recordSyncOutcome(account, outcome);
    expect(outcome).toEqual({ status: "reconnect" });
    expect(await state(account.id)).toMatchObject({
      sync_status: "reconnect",
      next_sync_at: null,
    });

    await saveAccountCredentials(account.id, {
      accessToken: "fresh-token",
      expiresAt: new Date(Date.now() + 60 * day).toISOString(),
    });
    expect(await state(account.id)).toMatchObject({
      sync_status: null,
      next_sync_at: null,
    });
    expect(await claimAll()).toContain(account.id);
  });
});
