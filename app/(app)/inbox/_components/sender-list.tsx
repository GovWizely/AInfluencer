import Link from "next/link";

import { categoryLabels } from "@/lib/inbox/categories.mjs";
import {
  avatarInitial,
  formatRelativeTime,
  isUnread,
  platformLabels,
} from "@/lib/inbox/format";
import type { SenderGroup } from "@/lib/inbox/senders";

export function SenderList({
  senders,
  showAccount,
}: {
  senders: SenderGroup[];
  showAccount: boolean;
}) {
  return (
    <ul className="divide-y divide-neutral-200 rounded-md border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
      {senders.map((sender) => {
        const { latest, participant, conversations, unreadCount } = sender;
        const unread = unreadCount > 0;
        const name =
          participant.participant_name || `@${participant.participant_handle}`;
        const accountCount = new Set(conversations.map((c) => c.account.id))
          .size;
        return (
          <li key={sender.key}>
            <details className="group">
              <summary className="flex cursor-pointer list-none items-start gap-3 px-4 py-3 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-neutral-900 [&::-webkit-details-marker]:hidden">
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
                      {participant.participant_name &&
                      latest.account.platform !== "youtube" &&
                      latest.account.platform !== "facebook" ? (
                        <span className="font-normal text-neutral-500">
                          @{participant.participant_handle}
                        </span>
                      ) : null}
                    </span>
                    {latest.last_message_at ? (
                      <time
                        dateTime={latest.last_message_at}
                        className="shrink-0 text-xs text-neutral-500"
                      >
                        {formatRelativeTime(latest.last_message_at)}
                      </time>
                    ) : null}
                  </span>
                  <span className="truncate text-sm text-neutral-500">
                    {latest.last_message_preview}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                    <span className="rounded-full bg-neutral-100 px-2 py-0.5 dark:bg-neutral-800">
                      {sender.category
                        ? categoryLabels[sender.category]
                        : "Unsorted"}
                    </span>
                    <span>
                      {conversations.length}{" "}
                      {conversations.length === 1
                        ? "conversation"
                        : "conversations"}
                    </span>
                    {unread ? (
                      <span className="font-medium text-blue-600 dark:text-blue-400">
                        {unreadCount} unread
                      </span>
                    ) : null}
                    <span>{platformLabels[latest.account.platform]}</span>
                    {showAccount ? (
                      <span>
                        {accountCount === 1
                          ? `to @${latest.account.handle}`
                          : `to ${accountCount} accounts`}
                      </span>
                    ) : null}
                    <span className="ml-auto group-open:hidden">
                      Show conversations
                    </span>
                    <span className="ml-auto hidden group-open:inline">
                      Hide conversations
                    </span>
                  </span>
                </span>
                <span
                  aria-hidden
                  className="mt-1 text-neutral-500 group-open:rotate-90"
                >
                  ›
                </span>
              </summary>
              <ul className="mx-4 mb-3 divide-y divide-neutral-200 border-l-2 border-neutral-200 pl-3 dark:divide-neutral-800 dark:border-neutral-800">
                {conversations.map((conversation) => {
                  const unread = isUnread(conversation);
                  return (
                    <li key={conversation.id}>
                      <Link
                        href={`/inbox/${conversation.id}`}
                        className="flex flex-col gap-1 rounded-sm px-3 py-3 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-neutral-900"
                      >
                        <span className="flex items-baseline justify-between gap-2 text-sm">
                          <span className={unread ? "font-semibold" : ""}>
                            {conversation.last_message_preview ||
                              "Open conversation"}
                          </span>
                          {conversation.last_message_at ? (
                            <time
                              dateTime={conversation.last_message_at}
                              className="shrink-0 text-xs text-neutral-500"
                            >
                              {formatRelativeTime(conversation.last_message_at)}
                            </time>
                          ) : null}
                        </span>
                        <span className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                          <span className="rounded-full bg-neutral-100 px-2 py-0.5 dark:bg-neutral-800">
                            {conversation.category
                              ? categoryLabels[conversation.category]
                              : "Unsorted"}
                          </span>
                          <span>
                            {conversation.kind === "comment"
                              ? "Comment"
                              : "Message"}
                          </span>
                          {showAccount ? (
                            <span>to @{conversation.account.handle}</span>
                          ) : null}
                          {unread ? (
                            <span className="font-medium text-blue-600 dark:text-blue-400">
                              Unread
                            </span>
                          ) : null}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
