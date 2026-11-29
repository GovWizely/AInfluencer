import Link from "next/link";
import { Suspense } from "react";

import { requireUser } from "@/lib/auth/session";
import { facebookConfig } from "@/lib/facebook/config";
import {
  avatarInitial,
  formatFollowers,
  formatRelativeTime,
  isUnread,
} from "@/lib/inbox/format";
import { listAccounts, listConversations } from "@/lib/inbox/queries";
import { accountFilterSchema } from "@/lib/inbox/schemas";
import { instagramConfig } from "@/lib/instagram/config";
import { isDemoAccount, isInstagramComment } from "@/lib/instagram/replies";

import { FacebookOnboarding } from "./_components/facebook-onboarding";
import { InstagramOnboarding } from "./_components/instagram-onboarding";
import { refreshInstagramComments } from "./connect";
import { refreshFacebookComments } from "./facebook-connect";

const platforms = { instagram: "Instagram", facebook: "Facebook" };
type Platform = keyof typeof platforms;

function platformLabel(platform: string) {
  return Object.hasOwn(platforms, platform)
    ? platforms[platform as Platform]
    : platform;
}

function filterUrl(platform?: Platform, account?: string) {
  const params = new URLSearchParams({
    ...(platform ? { platform } : {}),
    ...(account ? { account } : {}),
  });
  return params.size ? `/inbox?${params}` : "/inbox";
}

export const metadata = { title: "Inbox · AInfluencer" };

export default function InboxPage({ searchParams }: PageProps<"/inbox">) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-semibold">Inbox</h1>
      <Suspense
        fallback={<p className="text-neutral-500">Loading conversations...</p>}
      >
        <Inbox searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Inbox({
  searchParams,
}: Pick<PageProps<"/inbox">, "searchParams">) {
  await requireUser();
  const { account, platform, instagram, handle, facebook, facebookHandle } =
    await searchParams;
  const platformFilter =
    platform === "instagram" || platform === "facebook" ? platform : undefined;
  const accountId = accountFilterSchema.parse(
    typeof account === "string" ? account : undefined,
  );

  const accounts = await listAccounts();
  const onboarding = (
    <>
      <InstagramOnboarding
        empty={!accounts.length}
        status={instagram}
        handle={handle}
        hasDemo={accounts.some(
          (account) =>
            account.platform === "instagram" &&
            isDemoAccount(account.external_id),
        )}
      />
      <FacebookOnboarding
        empty={!accounts.length}
        status={facebook}
        handle={facebookHandle}
        hasDemo={accounts.some(
          (account) =>
            account.platform === "facebook" &&
            isDemoAccount(account.external_id),
        )}
      />
    </>
  );
  if (accounts.length === 0) return onboarding;

  const visibleAccounts = accounts.filter(
    (a) => !platformFilter || a.platform === platformFilter,
  );
  const selected = visibleAccounts.find((a) => a.id === accountId);
  const conversations = await listConversations(selected?.id, platformFilter);
  const refreshableInstagram = instagramConfig()
    ? visibleAccounts.filter(
        (a) =>
          a.platform === "instagram" &&
          !isDemoAccount(a.external_id) &&
          (!selected || selected.id === a.id),
      )
    : [];
  const refreshableFacebook = facebookConfig()
    ? visibleAccounts.filter(
        (a) =>
          a.platform === "facebook" &&
          !isDemoAccount(a.external_id) &&
          (!selected || selected.id === a.id),
      )
    : [];

  return (
    <div className="flex flex-col gap-4">
      {onboarding}
      <nav aria-label="Filter by platform" className="flex flex-wrap gap-2">
        <FilterChip
          href={filterUrl(undefined, selected?.id)}
          active={!platformFilter}
          label="All platforms"
        />
        {(Object.keys(platforms) as Platform[]).map((p) => (
          <FilterChip
            key={p}
            href={filterUrl(
              p,
              selected?.platform === p ? selected.id : undefined,
            )}
            active={platformFilter === p}
            label={platforms[p]}
          />
        ))}
      </nav>
      <nav aria-label="Filter by account" className="flex flex-wrap gap-2">
        <FilterChip
          href={filterUrl(platformFilter)}
          active={!selected}
          label="All accounts"
        />
        {visibleAccounts.map((a) => (
          <FilterChip
            key={a.id}
            href={filterUrl(platformFilter, a.id)}
            active={selected?.id === a.id}
            label={`@${a.handle}`}
            detail={[
              !platformFilter && platformLabel(a.platform),
              (a.platform !== "facebook" || a.followers > 0) &&
                formatFollowers(a.followers),
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        ))}
      </nav>
      {refreshableInstagram.map((a) => (
        <form key={a.id} action={refreshInstagramComments}>
          <input type="hidden" name="account" value={a.id} />
          <button type="submit" className="text-sm font-medium underline">
            Check for new Instagram comments for @{a.handle}
          </button>
        </form>
      ))}
      {refreshableFacebook.map((a) => (
        <form key={a.id} action={refreshFacebookComments}>
          <input type="hidden" name="account" value={a.id} />
          <button type="submit" className="text-sm font-medium underline">
            Check for new Facebook comments for @{a.handle}
          </button>
        </form>
      ))}

      {conversations.length === 0 ? (
        <p className="rounded-md border border-dashed border-neutral-300 p-6 text-center text-neutral-500 dark:border-neutral-700">
          No conversations{selected ? ` for @${selected.handle}` : ""} yet.
        </p>
      ) : (
        <ul className="divide-y divide-neutral-200 rounded-md border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
          {conversations.map((c) => {
            const unread = isUnread(c);
            const name = c.participant_name || `@${c.participant_handle}`;
            const isFb = c.account.platform === "facebook";
            const isIgComment =
              c.account.platform === "instagram" &&
              isInstagramComment(c.external_id);
            const kindLabel = isFb
              ? "Facebook comment"
              : isIgComment
                ? "Instagram comment"
                : platformLabel(c.account.platform);
            return (
              <li key={c.id}>
                <Link
                  href={`/inbox/${c.id}`}
                  className="flex items-start gap-3 px-4 py-3 hover:bg-neutral-50 dark:hover:bg-neutral-900"
                >
                  <span
                    aria-hidden
                    className="mt-1 flex size-9 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-sm font-medium uppercase dark:bg-neutral-800"
                  >
                    {avatarInitial(name)}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex items-baseline justify-between gap-2">
                      <span
                        className={`truncate ${unread ? "font-semibold" : ""}`}
                      >
                        {name}{" "}
                        {!isFb ? (
                          <span className="font-normal text-neutral-500">
                            @{c.participant_handle}
                          </span>
                        ) : null}
                      </span>
                      {c.last_message_at ? (
                        <time
                          dateTime={c.last_message_at}
                          className="shrink-0 text-xs text-neutral-500"
                        >
                          {formatRelativeTime(c.last_message_at)}
                        </time>
                      ) : null}
                    </span>
                    <span className="flex items-center gap-2">
                      <span
                        className={`truncate text-sm ${unread ? "text-neutral-900 dark:text-neutral-100" : "text-neutral-500"}`}
                      >
                        {c.last_message_preview}
                      </span>
                      {unread ? (
                        <span className="ml-auto size-2 shrink-0 rounded-full bg-blue-600">
                          <span className="sr-only">Unread</span>
                        </span>
                      ) : null}
                    </span>
                    {!selected || isFb || isIgComment ? (
                      <span className="text-xs text-neutral-400">
                        {kindLabel}
                        {selected ? "" : ` · to @${c.account.handle}`}
                      </span>
                    ) : null}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function FilterChip({
  href,
  active,
  label,
  detail,
}: {
  href: string;
  active: boolean;
  label: string;
  detail?: string;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`rounded-full border px-3 py-1 text-sm ${
        active
          ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
          : "border-neutral-300 hover:border-neutral-500 dark:border-neutral-700"
      }`}
    >
      {label}
      {detail ? <span className="ml-1 opacity-60">{detail}</span> : null}
    </Link>
  );
}
