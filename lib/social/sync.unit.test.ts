import { afterEach, describe, expect, it, vi } from "vitest";

import { facebook } from "@/lib/facebook/meta";
import {
  InstagramRequestError,
  refreshAccessToken,
} from "@/lib/instagram/meta";
import { createAdminClient } from "@/lib/supabase/admin";
import { tiktok } from "@/lib/tiktok/api";
import { youtube } from "@/lib/youtube/google";

import {
  isMetaRateLimit,
  retryAfterMs,
  SocialRateLimitError,
  SocialReconnectError,
} from "./errors";
import {
  classifySyncError,
  nextSyncDelayMs,
  recordSyncOutcome,
  runScheduledSync,
  type SyncAccount,
  syncAccount,
  syncIntervalMs,
} from "./sync";
import { describeSyncStatus } from "./sync-status";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const minute = 60_000;
const now = Date.parse("2026-11-30T12:00:00Z");

function json(body: unknown, status = 200, headers?: HeadersInit) {
  return new Response(JSON.stringify(body), { status, headers });
}

function account(overrides: Partial<SyncAccount> = {}): SyncAccount {
  return {
    id: "a1",
    platform: "youtube",
    external_id: "UC1",
    handle: "studio",
    sync_failures: 0,
    ...overrides,
  };
}

function adminStub(queue: SyncAccount[] = []) {
  const updates: { id: string; values: Record<string, unknown> }[] = [];
  const client = {
    rpc: vi.fn(async () => ({
      data: queue.length ? [queue.shift()] : [],
      error: null,
    })),
    from: vi.fn(() => ({
      update: (values: Record<string, unknown>) => ({
        eq: async (_: string, id: string) => {
          updates.push({ id, values });
          return { error: null };
        },
      }),
    })),
  };
  vi.mocked(createAdminClient).mockReturnValue(client as never);
  return { client, updates };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("rate-limit parsing", () => {
  it("reads Retry-After seconds and dates, capped at a day", () => {
    expect(retryAfterMs("120", now)).toBe(120_000);
    expect(retryAfterMs(new Date(now + 5 * minute).toUTCString(), now)).toBe(
      5 * minute,
    );
    expect(retryAfterMs("999999", now)).toBe(24 * 60 * minute);
    expect(retryAfterMs("soon", now)).toBeNull();
    expect(retryAfterMs(null, now)).toBeNull();
  });

  it("recognizes Graph API throttling codes", () => {
    for (const code of [4, 17, 32, 613, 80001, 80014])
      expect(isMetaRateLimit(400, code)).toBe(true);
    expect(isMetaRateLimit(429, undefined)).toBe(true);
    expect(isMetaRateLimit(400, 100)).toBe(false);
    expect(isMetaRateLimit(400, 190)).toBe(false);
  });
});

describe("provider rate limits", () => {
  const meta = { appId: "app", appSecret: "secret", version: "v27.0" };

  it("raises Facebook throttling with its retry delay", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({ error: { code: 32 } }, 400, { "retry-after": "60" }),
      ),
    );
    const failure = await facebook(meta as never, "token")
      .comments("post")
      .catch((error) => error);
    expect(failure).toBeInstanceOf(SocialRateLimitError);
    expect(failure.retryAfterMs).toBe(60_000);
  });

  it("asks to reconnect when a Facebook token is revoked", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: { code: 190 } }, 400)),
    );
    await expect(
      facebook(meta as never, "token").comments("post"),
    ).rejects.toBeInstanceOf(SocialReconnectError);
  });

  it("raises Instagram throttling instead of a request error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: { code: 17 } }, 400)),
    );
    await expect(refreshAccessToken("token")).rejects.toBeInstanceOf(
      SocialRateLimitError,
    );
  });

  it("raises YouTube quota errors but not other 403s", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        json({ error: { errors: [{ reason: "quotaExceeded" }] } }, 403),
      )
      .mockResolvedValueOnce(
        json({ error: { errors: [{ reason: "forbidden" }] } }, 403),
      );
    vi.stubGlobal("fetch", fetch);
    await expect(youtube("token").threads("UC1")).rejects.toBeInstanceOf(
      SocialRateLimitError,
    );
    const other = await youtube("token")
      .threads("UC1")
      .catch((error) => error);
    expect(other).not.toBeInstanceOf(SocialRateLimitError);
  });

  it("raises TikTok throttling and expired tokens", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(json({ code: 40100, message: "too frequent" }))
        .mockResolvedValueOnce(json({ code: 40105, message: "invalid" })),
    );
    await expect(tiktok("token", "biz").profile()).rejects.toBeInstanceOf(
      SocialRateLimitError,
    );
    await expect(tiktok("token", "biz").profile()).rejects.toBeInstanceOf(
      SocialReconnectError,
    );
  });
});

describe("sync scheduling", () => {
  it("classifies failures", () => {
    expect(classifySyncError(new SocialRateLimitError(5000))).toEqual({
      status: "rate_limited",
      retryAfterMs: 5000,
    });
    expect(classifySyncError(new SocialReconnectError())).toEqual({
      status: "reconnect",
    });
    expect(classifySyncError(new InstagramRequestError(400, 190))).toEqual({
      status: "reconnect",
    });
    expect(classifySyncError(new Error("boom"))).toEqual({ status: "failed" });
  });

  it("backs off exponentially and honors Retry-After", () => {
    expect(nextSyncDelayMs({ status: "ok" }, 0)).toBe(syncIntervalMs);
    expect(nextSyncDelayMs({ status: "reconnect" }, 0)).toBeNull();
    expect(nextSyncDelayMs({ status: "failed" }, 1)).toBe(15 * minute);
    expect(nextSyncDelayMs({ status: "failed" }, 3)).toBe(60 * minute);
    expect(nextSyncDelayMs({ status: "failed" }, 20)).toBe(24 * 60 * minute);
    expect(
      nextSyncDelayMs(
        { status: "rate_limited", retryAfterMs: 2 * 60 * minute },
        1,
      ),
    ).toBe(2 * 60 * minute);
    expect(
      nextSyncDelayMs({ status: "rate_limited", retryAfterMs: 1000 }, 1),
    ).toBe(15 * minute);
  });

  it("skips platforms that aren't configured", async () => {
    expect(await syncAccount(account({ platform: "youtube" }))).toEqual({
      status: "skipped",
    });
    expect(await syncAccount(account({ platform: "reddit" }))).toEqual({
      status: "skipped",
    });
  });

  it("records success, failures and reconnects", async () => {
    const { updates } = adminStub();
    await recordSyncOutcome(
      account({ sync_failures: 2 }),
      { status: "ok" },
      now,
    );
    await recordSyncOutcome(
      account({ sync_failures: 1 }),
      { status: "rate_limited", retryAfterMs: null },
      now,
    );
    await recordSyncOutcome(account(), { status: "reconnect" }, now);
    await recordSyncOutcome(account(), { status: "skipped" }, now);
    const at = new Date(now).toISOString();
    expect(updates.map((update) => update.values)).toEqual([
      {
        sync_started_at: null,
        next_sync_at: new Date(now + syncIntervalMs).toISOString(),
        sync_status: "ok",
        sync_checked_at: at,
        sync_failures: 0,
        last_synced_at: at,
      },
      {
        sync_started_at: null,
        next_sync_at: new Date(now + 30 * minute).toISOString(),
        sync_status: "rate_limited",
        sync_checked_at: at,
        sync_failures: 2,
      },
      {
        sync_started_at: null,
        next_sync_at: null,
        sync_status: "reconnect",
        sync_checked_at: at,
        sync_failures: 0,
      },
      {
        sync_started_at: null,
        next_sync_at: new Date(now + syncIntervalMs).toISOString(),
      },
    ]);
  });

  it("works through every due account and summarizes the run", async () => {
    const queue = Array.from({ length: 5 }, (_, index) =>
      account({ id: `a${index}` }),
    );
    const { updates } = adminStub(queue);
    const summary = await runScheduledSync({ budgetMs: 60_000 });
    expect(summary).toEqual({
      ok: 0,
      skipped: 5,
      reconnect: 0,
      rate_limited: 0,
      failed: 0,
    });
    expect(updates.map((update) => update.id).sort()).toEqual([
      "a0",
      "a1",
      "a2",
      "a3",
      "a4",
    ]);
  });

  it("stops claiming accounts once the time budget is spent", async () => {
    const { client } = adminStub([account()]);
    await runScheduledSync({ budgetMs: 0 });
    expect(client.rpc).not.toHaveBeenCalled();
  });
});

describe("settings sync status", () => {
  const base = {
    last_synced_at: null,
    sync_status: null,
    sync_checked_at: null,
    next_sync_at: null,
  };

  it("shows when the account last synced", () => {
    expect(describeSyncStatus(base, now)).toEqual({
      text: "Not synced yet",
      problem: false,
    });
    expect(
      describeSyncStatus(
        {
          ...base,
          sync_status: "ok",
          last_synced_at: new Date(now - 5 * minute).toISOString(),
        },
        now,
      ),
    ).toEqual({ text: "Last synced 5m ago", problem: false });
    expect(
      describeSyncStatus(
        { ...base, last_synced_at: "2026-11-01T00:00:00Z" },
        now,
      ).text,
    ).toBe("Last synced on Nov 1");
  });

  it("explains sync problems", () => {
    const synced = new Date(now - 2 * 60 * minute).toISOString();
    expect(
      describeSyncStatus(
        {
          ...base,
          last_synced_at: synced,
          sync_status: "rate_limited",
          next_sync_at: new Date(now + 20 * minute).toISOString(),
        },
        now,
      ),
    ).toEqual({
      text: "Last synced 2h ago · The platform is limiting requests. Syncing will retry in 20m.",
      problem: true,
    });
    expect(
      describeSyncStatus({ ...base, sync_status: "reconnect" }, now).text,
    ).toBe(
      "Not synced yet · Sign-in expired. Connect the account again to resume syncing.",
    );
    expect(
      describeSyncStatus(
        {
          ...base,
          sync_status: "failed",
          sync_checked_at: new Date(now - 10 * minute).toISOString(),
        },
        now,
      ),
    ).toEqual({
      text: "Not synced yet · The last sync (10m ago) didn't finish. It will retry automatically.",
      problem: true,
    });
  });
});
