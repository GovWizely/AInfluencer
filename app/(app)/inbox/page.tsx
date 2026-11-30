import Link from "next/link";
import { Suspense } from "react";

import { requireUser } from "@/lib/auth/session";
import { facebookConfig } from "@/lib/facebook/config";
import {
  categories,
  categoryLabels,
  categorySchema,
} from "@/lib/inbox/categories.mjs";
import {
  avatarInitial,
  formatFollowers,
  formatRelativeTime,
  isUnread,
  platformLabels,
} from "@/lib/inbox/format";
import {
  listAccounts,
  listConversations,
  type Platform,
  platforms,
} from "@/lib/inbox/queries";
import { accountFilterSchema } from "@/lib/inbox/schemas";
import { instagramConfig } from "@/lib/instagram/config";
import { isDemoAccount } from "@/lib/instagram/replies";
import { youtubeConfig } from "@/lib/youtube/config";

import { FacebookOnboarding } from "./_components/facebook-onboarding";
import { InstagramOnboarding } from "./_components/instagram-onboarding";
import { YouTubeOnboarding } from "./_components/youtube-onboarding";
import { refreshInstagramComments } from "./connect";
import { refreshFacebookComments } from "./facebook-connect";
import { refreshYouTubeComments } from "./youtube-connect";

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
  const {
    account,
    category,
    platform,
    instagram,
    tiktok,
    handle,
    youtube,
    youtubeHandle,
    facebook,
    facebookHandle,
  } = await searchParams;
  const platformFilter = platforms.find((option) => option === platform);
  const categoryFilter =
    category === "unsorted"
      ? category
      : categorySchema.safeParse(category).data;
  const accountId = accountFilterSchema.parse(
    typeof account === "string" ? account : undefined,
  );

  const accounts = await listAccounts();
  const onboarding = (
    <>
      <InstagramOnboarding
        empty={!accounts.length}
        status={instagram}
        tiktokStatus={tiktok}
        handle={handle}
        hasDemo={accounts.some(
          (a) =>
            (a.platform === "instagram" || a.platform === "tiktok") &&
            isDemoAccount(a.external_id),
        )}
      />
      <YouTubeOnboarding
        empty={!accounts.length}
        status={youtube}
        handle={youtubeHandle}
        hasDemo={accounts.some(
          (a) => a.platform === "youtube" && isDemoAccount(a.external_id),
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
  const refreshable = youtubeConfig()
    ? visibleAccounts.filter(
        (a) =>
          a.platform === "youtube" &&
          !isDemoAccount(a.external_id) &&
          (!selected || selected.id === a.id),
      )
    : [];
  const connected = platforms.filter((option: Platform) =>
    accounts.some((a) => a.platform === option),
  );
  const conversations = await listConversations({
    accountId: selected?.id,
    platform: platformFilter,
    category: categoryFilter,
  });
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
  const filters = {
    account: selected?.id,
    platform: platformFilter,
    category: categoryFilter,
  };
  function filterHref(change: Partial<typeof filters>) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...filters, ...change })) {
      if (value) params.set(key, value);
    }
    const query = params.toString();
    return query ? `/inbox?${query}` : "/inbox";
  }
  const spam = categoryFilter
    ? []
    : conversations.filter((c) => c.category === "spam");
  const leads = categoryFilter
    ? []
    : conversations.filter((c) => c.category === "sales_lead");
  const main = categoryFilter
    ? conversations
    : conversations.filter(
        (c) => c.category !== "spam" && c.category !== "sales_lead",
      );

  return (
    <div className="flex flex-col gap-4">
      {onboarding}
      <nav aria-label="Filter by platform" className="flex flex-wrap gap-2">
        <FilterChip
          href={filterHref({ platform: undefined })}
          active={!platformFilter}
          label="All platforms"
        />
        {connected.map((platform) => (
          <FilterChip
            key={platform}
            href={filterHref({
              platform,
              account:
                selected?.platform === platform ? selected.id : undefined,
            })}
            active={platformFilter === platform}
            label={platformLabels[platform]}
          />
        ))}
      </nav>
      <nav aria-label="Filter by account" className="flex flex-wrap gap-2">
        <FilterChip
          href={filterHref({ account: undefined })}
          active={!selected}
          label="All accounts"
        />
        {visibleAccounts.map((a) => (
          <FilterChip
            key={a.id}
            href={filterHref({ account: a.id })}
            active={selected?.id === a.id}
            label={`@${a.handle}`}
            detail={[
              !platformFilter && platformLabels[a.platform],
              ((a.platform !== "youtube" && a.platform !== "facebook") ||
                a.followers > 0) &&
                formatFollowers(a.followers),
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        ))}
      </nav>
      <nav aria-label="Filter by category" className="flex flex-wrap gap-2">
        <FilterChip
          href={filterHref({ category: undefined })}
          active={!categoryFilter}
          label="All categories"
        />
        {categories.map((category) => (
          <FilterChip
            key={category}
            href={filterHref({ category })}
            active={category === categoryFilter}
            label={categoryLabels[category]}
          />
        ))}
        <FilterChip
          href={filterHref({ category: "unsorted" })}
          active={categoryFilter === "unsorted"}
          label="Unsorted"
        />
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
            Check recent Facebook posts for new comments on @{a.handle}
          </button>
        </form>
      ))}

      {refreshable.map((a) => (
        <form key={a.id} action={refreshYouTubeComments}>
          <input type="hidden" name="account" value={a.id} />
          <button type="submit" className="text-sm font-medium underline">
            Check for new YouTube comments for @{a.handle}
          </button>
        </form>
      ))}

      {!conversations.length ? (
        <p className="rounded-md border border-dashed border-neutral-300 p-6 text-center text-neutral-500 dark:border-neutral-700">
          {categoryFilter
            ? categoryFilter === "unsorted"
              ? "No unsorted conversations."
              : "No conversations in this category."
            : `No conversations${selected ? ` for @${selected.handle}` : ""} yet.`}
        </p>
      ) : null}
      {leads.length > 0 ? (
        <section aria-labelledby="sales-leads" className="flex flex-col gap-2">
          <h2 id="sales-leads" className="text-sm font-semibold">
            Sales leads
          </h2>
          <ConversationList conversations={leads} showAccount={!selected} />
        </section>
      ) : null}
      {main.length > 0 ? (
        <ConversationList conversations={main} showAccount={!selected} />
      ) : null}
      {spam.length > 0 ? (
        <details key={`${platformFilter}:${selected?.id}`}>
          <summary className="cursor-pointer rounded-md border border-neutral-200 px-4 py-2 text-sm dark:border-neutral-800">
            Spam ({spam.length})
          </summary>
          <div className="mt-2">
            <ConversationList conversations={spam} showAccount={!selected} />
          </div>
        </details>
      ) : null}
    </div>
  );
}

function ConversationList({
  conversations,
  showAccount,
}: {
  conversations: Awaited<ReturnType<typeof listConversations>>;
  showAccount: boolean;
}) {
  return (
    <ul className="divide-y divide-neutral-200 rounded-md border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
      {conversations.map((c) => {
        const unread = isUnread(c);
        const name = c.participant_name || `@${c.participant_handle}`;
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
                  <span className={`truncate ${unread ? "font-semibold" : ""}`}>
                    {name}{" "}
                    {c.account.platform !== "youtube" &&
                    c.account.platform !== "facebook" ? (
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
                <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                  <span className="rounded-full bg-neutral-100 px-2 py-0.5 dark:bg-neutral-800">
                    {c.category ? categoryLabels[c.category] : "Unsorted"}
                  </span>
                  <span>
                    {platformLabels[c.account.platform]}
                    {c.kind === "comment" ? " comment" : " message"}
                  </span>
                  {showAccount ? <span>to @{c.account.handle}</span> : null}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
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
