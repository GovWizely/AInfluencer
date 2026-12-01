import "server-only";

import { facebookConfig } from "@/lib/facebook/config";
import { importFacebookComments } from "@/lib/facebook/inbox";
import { facebook } from "@/lib/facebook/meta";
import { instagramConfig } from "@/lib/instagram/config";
import { importInstagramComments, importMessages } from "@/lib/instagram/inbox";
import {
  instagram,
  isInstagramPermissionError,
  refreshAccessToken,
} from "@/lib/instagram/meta";
import { createAdminClient } from "@/lib/supabase/admin";
import { tiktokConfig } from "@/lib/tiktok/config";
import { importComments, tiktokSession } from "@/lib/tiktok/inbox";
import { youtubeConfig } from "@/lib/youtube/config";
import { importYouTubeComments, youtubeForAccount } from "@/lib/youtube/inbox";

import { readAccountCredentials, saveAccountCredentials } from "./credentials";
import { SocialRateLimitError, SocialReconnectError } from "./errors";
import type { SocialPlatform } from "./providers";

export type SyncAccount = {
  id: string;
  platform: string;
  external_id: string;
  handle: string;
  sync_failures: number;
};

export type SyncOutcome =
  | { status: "ok" }
  | { status: "skipped" }
  | { status: "reconnect" }
  | { status: "rate_limited"; retryAfterMs: number | null }
  | { status: "failed" };

export const syncIntervalMs = 60 * 60_000;
const minuteMs = 60_000;
const maxBackoffMs = 24 * 60 * minuteMs;
// Instagram long-lived tokens last 60 days and can be renewed once a day old.
const instagramRenewWithinMs = 30 * 24 * 60 * minuteMs;
const instagramCatchUp = { maxThreads: 25, perThread: 5 };

export function classifySyncError(error: unknown): SyncOutcome {
  if (error instanceof SocialRateLimitError)
    return { status: "rate_limited", retryAfterMs: error.retryAfterMs };
  if (
    error instanceof SocialReconnectError ||
    isInstagramPermissionError(error)
  )
    return { status: "reconnect" };
  return { status: "failed" };
}

/** Delay before the next attempt, or null to wait for the owner to reconnect. */
export function nextSyncDelayMs(outcome: SyncOutcome, failures: number) {
  switch (outcome.status) {
    case "ok":
    case "skipped":
      return syncIntervalMs;
    case "reconnect":
      return null;
    case "rate_limited":
    case "failed": {
      const backoff = Math.min(
        15 * minuteMs * 2 ** Math.max(failures - 1, 0),
        maxBackoffMs,
      );
      return outcome.status === "rate_limited" && outcome.retryAfterMs
        ? Math.max(outcome.retryAfterMs, backoff)
        : backoff;
    }
  }
}

async function syncInstagram(account: SyncAccount) {
  const config = instagramConfig();
  if (!config) return false;
  const credential = await readAccountCredentials(account.id);
  if (!credential?.expiresAt) throw new SocialReconnectError();
  const expiresAt = Date.parse(credential.expiresAt);
  if (expiresAt <= Date.now()) throw new SocialReconnectError();
  let token = credential.accessToken;
  if (expiresAt - Date.now() < instagramRenewWithinMs) {
    const renewed = await refreshAccessToken(token);
    await saveAccountCredentials(
      account.id,
      { accessToken: renewed.token, expiresAt: renewed.expiresAt },
      credential.expiresAt,
    );
    token = renewed.token;
  }
  const api = instagram(config, token, account.external_id);
  // Webhooks deliver new DMs; the scheduled pass is a bounded catch-up of the
  // most recent threads so paced requests fit in one run.
  let commentFailure: { error: unknown } | null = null;
  try {
    await importInstagramComments(account, api);
  } catch (error) {
    if (error instanceof SocialRateLimitError) throw error;
    commentFailure = { error };
  }
  await importMessages(account, api, instagramCatchUp);
  if (commentFailure) throw commentFailure.error;
  return true;
}

async function syncYouTube(account: SyncAccount) {
  const config = youtubeConfig();
  if (!config) return false;
  await importYouTubeComments(
    account,
    await youtubeForAccount(account.id, config),
  );
  return true;
}

async function syncTikTok(account: SyncAccount) {
  const config = tiktokConfig();
  if (!config) return false;
  await importComments(account, await tiktokSession(config, account));
  return true;
}

async function syncFacebook(account: SyncAccount) {
  const config = facebookConfig();
  if (!config) return false;
  const credential = await readAccountCredentials(account.id);
  if (!credential) throw new SocialReconnectError();
  await importFacebookComments(
    account,
    facebook(config, credential.accessToken),
  );
  return true;
}

const syncers: Record<
  SocialPlatform,
  (account: SyncAccount) => Promise<boolean>
> = {
  instagram: syncInstagram,
  youtube: syncYouTube,
  tiktok: syncTikTok,
  facebook: syncFacebook,
};

/** Renews the account's sign-in if needed and imports its latest activity. */
export async function syncAccount(account: SyncAccount): Promise<SyncOutcome> {
  const sync = syncers[account.platform as SocialPlatform];
  if (!sync) return { status: "skipped" };
  const before = await readAccountCredentials(account.id).catch(() => null);
  try {
    return (await sync(account)) ? { status: "ok" } : { status: "skipped" };
  } catch (error) {
    const outcome = classifySyncError(error);
    if (outcome.status !== "reconnect") return outcome;
    // A token saved mid-sync (an owner reconnecting, or a renewal) means the
    // failure may be stale; retry instead of waiting for another reconnect.
    const after = await readAccountCredentials(account.id).catch(() => null);
    return after && after.accessToken !== before?.accessToken
      ? { status: "failed" }
      : outcome;
  }
}

export async function recordSyncOutcome(
  account: SyncAccount,
  outcome: SyncOutcome,
  now = Date.now(),
) {
  const failures =
    outcome.status === "rate_limited" || outcome.status === "failed"
      ? account.sync_failures + 1
      : 0;
  const delay = nextSyncDelayMs(outcome, failures);
  const checkedAt = new Date(now).toISOString();
  const { error } = await createAdminClient()
    .from("social_accounts")
    .update({
      sync_started_at: null,
      next_sync_at: delay === null ? null : new Date(now + delay).toISOString(),
      ...(outcome.status === "skipped"
        ? {}
        : {
            sync_status: outcome.status,
            sync_checked_at: checkedAt,
            sync_failures: failures,
            ...(outcome.status === "ok" ? { last_synced_at: checkedAt } : {}),
          }),
    })
    .eq("id", account.id);
  if (error) throw error;
}

export type SyncRunSummary = Record<SyncOutcome["status"], number>;

/**
 * Syncs due accounts until none are left or the time budget runs out.
 * Accounts are leased one at a time, so a run cut short leaves no account
 * claimed but unsynced beyond the lease.
 */
export async function runScheduledSync({
  budgetMs,
  concurrency = 3,
}: {
  budgetMs: number;
  concurrency?: number;
}): Promise<SyncRunSummary> {
  const admin = createAdminClient();
  const deadline = Date.now() + budgetMs;
  const summary: SyncRunSummary = {
    ok: 0,
    skipped: 0,
    reconnect: 0,
    rate_limited: 0,
    failed: 0,
  };
  let exhausted = false;

  async function worker() {
    while (!exhausted && Date.now() < deadline) {
      const { data, error } = await admin.rpc("claim_account_syncs", {
        batch_size: 1,
      });
      if (error) throw error;
      const account = data[0];
      if (!account) {
        exhausted = true;
        return;
      }
      const outcome = await syncAccount(account);
      summary[outcome.status]++;
      if (outcome.status !== "ok" && outcome.status !== "skipped")
        console.warn("Scheduled social sync did not complete", {
          accountId: account.id,
          platform: account.platform,
          status: outcome.status,
        });
      await recordSyncOutcome(account, outcome);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  return summary;
}
