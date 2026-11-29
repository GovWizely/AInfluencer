"use client";

import { useActionState } from "react";

import {
  categories,
  categoryLabels,
  type InboxCategory,
} from "@/lib/inbox/categories.mjs";

export function MoveConversationForm({
  action,
  category,
}: {
  action: (error: string | null, data: FormData) => Promise<string | null>;
  category: InboxCategory | null;
}) {
  const [error, submit, pending] = useActionState(action, null);
  return (
    <form action={submit} className="flex flex-wrap items-center gap-2 text-sm">
      <label htmlFor="move-category">Move to</label>
      <select
        id="move-category"
        name="category"
        defaultValue=""
        disabled={pending}
        required
        className="rounded-md border border-neutral-300 bg-white px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"
      >
        <option value="" disabled>
          Choose a category
        </option>
        {categories.map((value) => (
          <option key={value} value={value} disabled={value === category}>
            {categoryLabels[value]}
          </option>
        ))}
      </select>
      <button
        type="submit"
        disabled={pending}
        className="rounded-md border border-neutral-300 px-3 py-1 hover:bg-neutral-100 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-800"
      >
        {pending ? "Moving…" : "Move"}
      </button>
      {error ? (
        <p role="alert" className="w-full text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </form>
  );
}
