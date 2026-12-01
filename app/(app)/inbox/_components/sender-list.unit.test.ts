import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { groupConversations, type Conversation } from "@/lib/inbox/senders";

import { SenderList } from "./sender-list";

it("starts collapsed with one sender summary and links to every original thread", () => {
  const conversation: Conversation = {
    id: "lead",
    kind: "dm",
    participant_name: "BrightLamp",
    participant_handle: "brightlamp.studio",
    participant_external_id: null,
    category: "sales_lead",
    last_message_at: "2026-11-30T12:00:00Z",
    last_inbound_at: "2026-11-30T12:00:00Z",
    last_message_preview: "Please send your media kit",
    read_at: null,
    account: { id: "maya", handle: "maya", platform: "instagram" },
  };
  const senders = groupConversations([
    conversation,
    {
      ...conversation,
      id: "comment",
      kind: "comment",
      category: "follow_up",
      read_at: "2026-11-30T13:00:00Z",
      account: { ...conversation.account, id: "dani", handle: "dani" },
    },
  ]);
  const html = renderToStaticMarkup(
    createElement(SenderList, { senders, showAccount: true }),
  );

  expect(html.match(/<summary/g)).toHaveLength(1);
  expect(html.match(/BrightLamp/g)).toHaveLength(1);
  expect(html).not.toContain("<details open");
  expect(html).toContain("2 conversations");
  expect(html).toContain("1 unread");
  expect(html).toContain("to 2 accounts");
  expect(html).toContain('href="/inbox/lead"');
  expect(html).toContain('href="/inbox/comment"');
  expect(html).toContain("to @maya");
  expect(html).toContain("to @dani");
  expect(html).toContain("Sales leads");
  expect(html).toContain("Follow up");
});
