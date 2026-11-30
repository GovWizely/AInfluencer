import { youtubeConfig, youtubeSampleAvailable } from "@/lib/youtube/config";
import { handleSchema } from "@/lib/youtube/onboarding";

import { connectYouTube } from "../youtube-connect";

const messages = {
  connected: "YouTube is connected. Your latest comments are in your inbox.",
  refreshed: "Your YouTube comments are up to date.",
  importFailed:
    "We couldn't load your YouTube comments right now. Try checking for new comments again.",
  reconnect: "Connect your YouTube channel again to see new comments.",
  different:
    "You signed in to a different YouTube channel. Choose the channel that matches your handle.",
  noChannel:
    "We couldn't find a YouTube channel on that Google account. Try signing in with the account that owns your channel.",
  taken: "This YouTube channel is already connected to another inbox.",
  failed: "We couldn't connect YouTube. Please try again.",
  expired: "That YouTube connection attempt expired. Please try again.",
  denied: "YouTube wasn't connected. You can try again when you're ready.",
  invalid: "Enter a valid YouTube handle, such as @yourhandle.",
  demo: "These are sample YouTube comments. Your channel isn't connected, and replies stay here.",
  unavailable: "Connecting YouTube is coming soon.",
};

export function YouTubeOnboarding({
  empty,
  status,
  handle,
  hasDemo,
}: {
  empty: boolean;
  status: unknown;
  handle: unknown;
  hasDemo: boolean;
}) {
  const enabled = !!youtubeConfig();
  const demo = !enabled && youtubeSampleAvailable();
  const pendingHandle = handleSchema.safeParse(handle);
  const notice =
    typeof status === "string" && Object.hasOwn(messages, status)
      ? messages[status as keyof typeof messages]
      : null;
  const form =
    enabled || demo ? (
      <form action={connectYouTube} className="flex max-w-sm flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="youtube-handle" className="text-sm font-medium">
            YouTube handle
          </label>
          <input
            key={pendingHandle.data}
            name="handle"
            id="youtube-handle"
            defaultValue={pendingHandle.data ? `@${pendingHandle.data}` : ""}
            placeholder="@yourhandle"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            required
            aria-describedby="youtube-handle-description"
            className="rounded-md border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700"
          />
          <p
            id="youtube-handle-description"
            className="text-sm text-neutral-500"
          >
            {demo
              ? "Enter a handle to preview sample video comments."
              : "Enter the handle on your channel to bring video comments into your inbox."}
          </p>
        </div>
        <button
          type="submit"
          className="self-start rounded-md bg-neutral-900 px-4 py-2 font-medium text-white dark:bg-white dark:text-neutral-900"
        >
          {demo ? "Open sample inbox" : "Connect YouTube"}
        </button>
      </form>
    ) : (
      <p className="text-sm text-neutral-500">{messages.unavailable}</p>
    );

  return (
    <section aria-label="Connect YouTube" className="flex flex-col gap-4">
      {notice || hasDemo ? (
        <p
          role="status"
          className="rounded-md bg-neutral-100 p-3 text-sm dark:bg-neutral-800"
        >
          {notice ?? messages.demo}
        </p>
      ) : null}
      {empty ? (
        <div className="flex flex-col gap-4 rounded-md border border-neutral-300 p-6 dark:border-neutral-700">
          <h2 className="text-xl font-semibold">Add YouTube</h2>
          {form}
        </div>
      ) : (
        <details
          open={
            ["different", "invalid", "noChannel", "reconnect"].some(
              (value) => value === status,
            ) || undefined
          }
        >
          <summary className="cursor-pointer text-sm font-medium">
            {demo ? "Preview another YouTube handle" : "Connect YouTube"}
          </summary>
          <div className="mt-3">{form}</div>
        </details>
      )}
    </section>
  );
}
