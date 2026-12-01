import { formatRelativeTime } from "@/lib/inbox/format";

export type AccountSyncState = {
  last_synced_at: string | null;
  sync_status: string | null;
  sync_checked_at: string | null;
  next_sync_at: string | null;
};

export type SyncStatusText = { text: string; problem: boolean };

function relative(iso: string, now: number) {
  const text = formatRelativeTime(iso, now);
  if (text === "now") return "just now";
  return /^\d+[mhd]$/.test(text) ? `${text} ago` : `on ${text}`;
}

function retryIn(iso: string | null, now: number) {
  const ms = iso ? Date.parse(iso) - now : 0;
  if (!(ms > 60_000)) return "soon";
  const minutes = Math.ceil(ms / 60_000);
  return minutes < 60 ? `in ${minutes}m` : `in ${Math.ceil(minutes / 60)}h`;
}

/** Settings page wording for an account's background sync state. */
export function describeSyncStatus(
  account: AccountSyncState,
  now: number = Date.now(),
): SyncStatusText {
  const synced = account.last_synced_at
    ? `Last synced ${relative(account.last_synced_at, now)}`
    : "Not synced yet";
  switch (account.sync_status) {
    case "reconnect":
      return {
        text: `${synced} · Sign-in expired. Connect the account again to resume syncing.`,
        problem: true,
      };
    case "rate_limited":
      return {
        text: `${synced} · The platform is limiting requests. Syncing will retry ${retryIn(
          account.next_sync_at,
          now,
        )}.`,
        problem: true,
      };
    case "failed":
      return {
        text: `${synced} · The last sync${
          account.sync_checked_at
            ? ` (${relative(account.sync_checked_at, now)})`
            : ""
        } didn't finish. It will retry automatically.`,
        problem: true,
      };
    default:
      return { text: synced, problem: false };
  }
}
