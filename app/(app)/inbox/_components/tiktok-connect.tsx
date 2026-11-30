"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";

import { tiktokHandleSchema } from "@/lib/tiktok/onboarding";

import { connectTikTok } from "../connect";

export function TikTokConnect({
  handle,
  demo,
}: {
  handle: string;
  demo: boolean;
}) {
  const [value, setValue] = useState(handle);
  const parsed = tiktokHandleSchema.safeParse(value);

  return (
    <form action={connectTikTok} className="flex max-w-sm flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor="tiktok-handle" className="text-sm font-medium">
          TikTok handle
        </label>
        <input
          name="handle"
          id="tiktok-handle"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="@yourhandle"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          required
          maxLength={25}
          aria-describedby="tiktok-handle-description"
          className="rounded-md border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700"
        />
        <p id="tiktok-handle-description" className="text-sm text-neutral-500">
          {parsed.success
            ? demo
              ? `Preview a sample inbox for @${parsed.data}.`
              : `We'll connect @${parsed.data} and bring comments on your videos into your inbox.`
            : "Enter the username that appears on your TikTok profile."}
        </p>
      </div>
      <ConnectButton demo={demo} />
    </form>
  );
}

function ConnectButton({ demo }: { demo: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="self-start rounded-md bg-neutral-900 px-4 py-2 font-medium text-white disabled:opacity-60 dark:bg-white dark:text-neutral-900"
    >
      {pending
        ? demo
          ? "Opening sample inbox…"
          : "Connecting…"
        : demo
          ? "Open sample inbox"
          : "Connect TikTok"}
    </button>
  );
}
