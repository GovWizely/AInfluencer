import { facebookConfig, facebookSampleAvailable } from "@/lib/facebook/config";
import { handleSchema } from "@/lib/facebook/onboarding";

import { connectFacebook } from "../facebook-connect";

const messages = {
  connected:
    "Facebook Page is connected. Comments from recent posts are in your inbox.",
  refreshed: "We checked recent Facebook posts for new comments.",
  importFailed:
    "We couldn't load your Facebook Page comments right now. Try checking for new comments again.",
  reconnect: "Connect your Facebook Page again to see new comments.",
  different:
    "You signed in with an account that doesn't manage that Facebook Page. Try again with the account that manages it.",
  noPage:
    "We couldn't find a Facebook Page on that account. Personal profiles can't be connected — sign in with an account that manages a Page.",
  taken: "This Facebook Page is already connected to another inbox.",
  failed: "We couldn't connect Facebook. Please try again.",
  expired: "That Facebook connection attempt expired. Please try again.",
  denied: "Facebook wasn't connected. You can try again when you're ready.",
  invalid: "Enter a valid Facebook Page handle, such as @yourpage.",
  demo: "These are sample Facebook Page comments. Your Page isn't connected, and replies stay here.",
  unavailable: "Connecting Facebook is coming soon.",
};

export function FacebookOnboarding({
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
  const enabled = !!facebookConfig();
  const demo = !enabled && facebookSampleAvailable();
  const pendingHandle = handleSchema.safeParse(handle);
  const notice =
    typeof status === "string" && Object.hasOwn(messages, status)
      ? messages[status as keyof typeof messages]
      : null;
  const form =
    enabled || demo ? (
      <form action={connectFacebook} className="flex max-w-sm flex-col gap-3">
        {status === "different" || status === "denied" ? (
          <input type="hidden" name="rerequest" value="true" />
        ) : null}
        <div className="flex flex-col gap-1">
          <label htmlFor="facebook-handle" className="text-sm font-medium">
            Facebook Page handle
          </label>
          <input
            key={pendingHandle.data}
            name="handle"
            id="facebook-handle"
            defaultValue={pendingHandle.data ? `@${pendingHandle.data}` : ""}
            placeholder="@yourpage"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            required
            aria-describedby="facebook-handle-description"
            className="rounded-md border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700"
          />
          <p
            id="facebook-handle-description"
            className="text-sm text-neutral-500"
          >
            {demo
              ? "Enter a Page handle to preview sample post comments."
              : "Enter your Facebook Page handle to bring post comments into your inbox. Personal profiles aren't supported."}
          </p>
        </div>
        <button
          type="submit"
          className="self-start rounded-md bg-neutral-900 px-4 py-2 font-medium text-white dark:bg-white dark:text-neutral-900"
        >
          {demo ? "Open sample inbox" : "Connect Facebook"}
        </button>
      </form>
    ) : (
      <p className="text-sm text-neutral-500">{messages.unavailable}</p>
    );

  return (
    <section
      id="connect-facebook"
      aria-label="Connect Facebook"
      className="flex flex-col gap-4"
    >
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
          <h2 className="text-xl font-semibold">Add a Facebook Page</h2>
          {form}
        </div>
      ) : (
        <details
          open={
            ["different", "invalid", "noPage", "reconnect", "connect"].some(
              (value) => value === status,
            ) || undefined
          }
        >
          <summary className="cursor-pointer text-sm font-medium">
            {demo ? "Preview another Facebook Page" : "Connect Facebook"}
          </summary>
          <div className="mt-3">{form}</div>
        </details>
      )}
    </section>
  );
}
