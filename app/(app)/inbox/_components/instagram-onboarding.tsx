import { publicEnv } from "@/lib/env";
import { handleSchema } from "@/lib/instagram/onboarding";
import { instagramOnboardingMode } from "@/lib/instagram/onboarding-mode";
import { tiktokConfig } from "@/lib/tiktok/config";
import { tiktokHandleSchema } from "@/lib/tiktok/onboarding";
import { isLocalSupabaseUrl } from "@/scripts/demo/seed.mjs";

import { InstagramConnect } from "./instagram-connect";
import { PlatformPicker } from "./platform-picker";
import { TikTokConnect } from "./tiktok-connect";

const messages = {
  failed: "We couldn't connect Instagram. Please try again.",
  expired: "That connection attempt expired. Please try again.",
  denied:
    "Instagram wasn't connected. If you're using a personal account, follow the guide below and try again.",
  personal:
    "Your Instagram is a personal account. Follow the steps below to switch to a Creator account.",
  different:
    "You signed in to a different Instagram account. Try again with the account that matches your handle.",
  invalid: "Enter a valid Instagram handle, such as @yourhandle.",
  taken: "This Instagram account is already connected to another inbox.",
  importing:
    "Instagram is connected. It may take a few minutes for your messages and comments to appear. Refresh your inbox to see what's new.",
  refreshed: "Your Instagram comments are up to date.",
  commentsFailed:
    "We couldn't load your Instagram comments right now. Try checking for new comments again.",
  reconnect: "Connect your Instagram again to see new comments.",
  demo: "This is a sample inbox. Your Instagram account isn't connected, and no messages will be sent.",
  unavailable: "Connecting Instagram is coming soon.",
};

const tiktokMessages = {
  failed: "We couldn't connect TikTok. Please try again.",
  expired: "That connection attempt expired. Please try again.",
  denied:
    "TikTok wasn't connected. If you're using a personal account, follow the guide below and try again.",
  different:
    "You signed in to a different TikTok account. Try again with the account that matches your handle.",
  invalid: "Enter a valid TikTok handle, such as @yourhandle.",
  taken: "This TikTok account is already connected to another inbox.",
  importing:
    "TikTok is connected. It may take a few minutes for comments on your videos to appear. Refresh your inbox to see what's new.",
  demo: "This is a sample inbox. Your TikTok account isn't connected, and no replies will be posted.",
  unavailable: "Connecting TikTok is coming soon.",
};

function pick<T extends object>(table: T, status: unknown) {
  return typeof status === "string" && Object.hasOwn(table, status)
    ? table[status as keyof T]
    : null;
}

export function InstagramOnboarding({
  empty,
  status,
  tiktokStatus,
  handle,
  hasDemo,
}: {
  empty: boolean;
  status: unknown;
  tiktokStatus?: unknown;
  handle: unknown;
  hasDemo: boolean;
}) {
  const previewable =
    process.env.NODE_ENV === "development" &&
    !!process.env.SUPABASE_SECRET_KEY &&
    isLocalSupabaseUrl(publicEnv.NEXT_PUBLIC_SUPABASE_URL);
  const mode = instagramOnboardingMode();
  const demo = mode === "demo";
  const tiktokEnabled = !!tiktokConfig();
  const tiktokDemo = !tiktokEnabled && previewable;
  const onTikTok = tiktokStatus !== undefined;
  const pendingHandle = (
    onTikTok ? tiktokHandleSchema : handleSchema
  ).safeParse(handle);
  const notice = onTikTok
    ? pick(tiktokMessages, tiktokStatus)
    : pick(messages, status);
  const guided = onTikTok
    ? tiktokStatus === "denied"
    : status === "personal" || status === "denied";
  const instagramForm =
    mode !== "unavailable" ? (
      <InstagramConnect
        key={pendingHandle.data}
        handle={onTikTok ? "" : (pendingHandle.data ?? "")}
        demo={demo}
        forceReauth={status === "different"}
      />
    ) : (
      <p className="text-sm text-neutral-500">
        Connecting Instagram is coming soon.
      </p>
    );
  const tiktokForm =
    tiktokEnabled || tiktokDemo ? (
      <TikTokConnect
        key={pendingHandle.data}
        handle={onTikTok ? (pendingHandle.data ?? "") : ""}
        demo={tiktokDemo}
      />
    ) : (
      <p className="text-sm text-neutral-500">
        Connecting TikTok is coming soon.
      </p>
    );
  const form = (
    <PlatformPicker
      initial={onTikTok ? "tiktok" : "instagram"}
      panels={{
        instagram: (
          <>
            {guided && !onTikTok ? <CreatorGuide open /> : null}
            {instagramForm}
            {guided && !onTikTok ? null : <CreatorGuide />}
          </>
        ),
        tiktok: (
          <>
            {guided && onTikTok ? <TikTokGuide open /> : null}
            {tiktokForm}
            {guided && onTikTok ? null : <TikTokGuide />}
          </>
        ),
      }}
    />
  );

  return (
    <section
      id="connect-instagram"
      aria-label="Connect an account"
      className="flex flex-col gap-4"
    >
      {notice || hasDemo ? (
        <p
          role="status"
          className="rounded-md bg-neutral-100 p-3 text-sm dark:bg-neutral-800"
        >
          {notice ??
            "Sample conversations aren't connected to your accounts. Replies to them stay here."}
        </p>
      ) : null}
      {empty ? (
        <div className="flex flex-col gap-4 rounded-md border border-neutral-300 p-6 dark:border-neutral-700">
          <h2 className="text-xl font-semibold">Set up your inbox</h2>
          <p className="text-sm text-neutral-500">
            Choose a platform and add your handle to get started.
          </p>
          {form}
        </div>
      ) : (
        <details
          open={
            guided ||
            status === "different" ||
            status === "connect" ||
            tiktokStatus === "different" ||
            undefined
          }
        >
          <summary className="cursor-pointer text-sm font-medium">
            {demo || tiktokDemo
              ? "Add or preview another account"
              : "Connect another account"}
          </summary>
          <div className="mt-3 flex flex-col gap-4">{form}</div>
        </details>
      )}
    </section>
  );
}

function CreatorGuide({ open }: { open?: boolean }) {
  return (
    <details open={open} className="text-sm">
      <summary className="cursor-pointer font-medium">
        Using a personal account? Switch to a Creator account
      </summary>
      <ol className="mt-3 list-decimal space-y-2 pl-5 text-neutral-600 dark:text-neutral-300">
        <li>
          Open the Instagram app, go to your profile, and tap the menu (☰) at
          the top right.
        </li>
        <li>
          Under For professionals, tap <strong>Account type and tools</strong>,
          then <strong>Switch to professional account</strong>.
        </li>
        <li>
          Choose a category that describes what you do. Select{" "}
          <strong>Creator</strong> and follow the prompts. Creator accounts are
          public.
        </li>
        <li>Come back here to connect Instagram when you&apos;re ready.</li>
      </ol>
    </details>
  );
}

function TikTokGuide({ open }: { open?: boolean }) {
  return (
    <details open={open} className="text-sm">
      <summary className="cursor-pointer font-medium">
        Using a personal account? Switch to a Business account
      </summary>
      <ol className="mt-3 list-decimal space-y-2 pl-5 text-neutral-600 dark:text-neutral-300">
        <li>
          Open the TikTok app, go to your profile, and tap the menu (☰) at the
          top right.
        </li>
        <li>
          Tap <strong>Settings and privacy</strong>, then{" "}
          <strong>Account</strong>.
        </li>
        <li>
          Tap <strong>Switch to Business Account</strong>, choose a category
          that describes what you do, and follow the prompts.
        </li>
        <li>Come back here to connect TikTok when you&apos;re ready.</li>
      </ol>
    </details>
  );
}
