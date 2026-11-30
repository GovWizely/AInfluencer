"use client";

import { type ReactNode, useState } from "react";

const labels = { instagram: "Instagram", tiktok: "TikTok" } as const;
type Platform = keyof typeof labels;

export function PlatformPicker({
  initial,
  panels,
}: {
  initial: Platform;
  panels: Record<Platform, ReactNode>;
}) {
  const [platform, setPlatform] = useState(initial);
  return (
    <div className="flex flex-col gap-4">
      <div
        role="radiogroup"
        aria-label="Platform"
        className="flex self-start rounded-full border border-neutral-300 p-1 dark:border-neutral-700"
      >
        {(Object.keys(labels) as Platform[]).map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={platform === option}
            onClick={() => setPlatform(option)}
            className={`rounded-full px-3 py-1 text-sm ${
              platform === option
                ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                : "text-neutral-600 dark:text-neutral-300"
            }`}
          >
            {labels[option]}
          </button>
        ))}
      </div>
      {panels[platform]}
    </div>
  );
}
