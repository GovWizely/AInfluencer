"use client";

import { useActionState, useEffect, useState } from "react";

import { MAX_REPLY_LENGTH } from "@/lib/inbox/schemas";
import { closedWindowMessage } from "@/lib/instagram/replies";

import type { ReplyFormState } from "../actions";

type ReplyFormProps = {
  action: (prev: ReplyFormState, formData: FormData) => Promise<ReplyFormState>;
  draft: string;
  participant: string;
  demo: boolean;
  platform: string;
  comment: boolean;
  replyUntil?: number;
};

const initialState: ReplyFormState = { error: null };

export function ReplyForm({
  action,
  draft,
  participant,
  demo,
  platform,
  comment,
  replyUntil,
}: ReplyFormProps) {
  const [state, formAction, pending] = useActionState(action, initialState);
  const [edit, setEdit] = useState<{ state: ReplyFormState; body: string }>();
  const [expiredDeadline, setExpiredDeadline] = useState<number>();
  const suggested = state === initialState && edit?.state !== state;
  const body =
    edit?.state === state
      ? edit.body
      : (state.body ?? (suggested ? draft : ""));
  const expired = replyUntil !== undefined && expiredDeadline === replyUntil;

  useEffect(() => {
    if (replyUntil === undefined) return;
    const timer = window.setTimeout(
      () => setExpiredDeadline(replyUntil),
      Math.max(0, replyUntil - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [replyUntil]);

  return (
    <form action={formAction} className="flex flex-col gap-2" noValidate>
      <label htmlFor="reply-body" className="sr-only">
        Reply to {participant}
      </label>
      <textarea
        id="reply-body"
        name="body"
        rows={3}
        maxLength={MAX_REPLY_LENGTH}
        required
        value={body}
        onChange={(event) => setEdit({ state, body: event.target.value })}
        placeholder={`Reply to ${participant}`}
        disabled={expired}
        readOnly={pending}
        aria-invalid={state.error ? true : undefined}
        aria-describedby={state.error ? "reply-error" : "reply-hint"}
        className="resize-y rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-base outline-none focus:border-neutral-900 dark:border-neutral-700 dark:focus:border-neutral-100"
      />
      <div className="flex items-center justify-between gap-4">
        {state.error ? (
          <p id="reply-error" role="alert" className="text-sm text-red-600">
            {state.error}
          </p>
        ) : (
          <p id="reply-hint" className="text-xs text-neutral-500">
            {draft && suggested && !expired ? (
              <>Suggested draft. Review before sending. </>
            ) : null}
            {expired
              ? closedWindowMessage
              : demo
                ? "This is a sample conversation. Replies stay here."
                : comment
                  ? `Your reply will be posted publicly on ${platform}.`
                  : `Your reply will be sent on ${platform}.`}
          </p>
        )}
        <button
          type="submit"
          disabled={pending || expired || !body.trim()}
          className="shrink-0 rounded-md bg-neutral-900 px-4 py-2 font-medium text-white disabled:opacity-60 dark:bg-white dark:text-neutral-900"
        >
          {pending ? "Sending..." : "Send"}
        </button>
      </div>
    </form>
  );
}
