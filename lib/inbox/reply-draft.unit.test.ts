import { expect, it } from "vitest";

import { getReplyTarget } from "./reply-draft";

const inbound = {
  id: "inbound",
  direction: "inbound",
  body: "What's your setup?",
  is_unsent: false,
  external_id: "original",
};
const outbound = {
  ...inbound,
  id: "outbound",
  direction: "outbound",
  external_id: "answer",
  body: "I use a window and a desk lamp.",
};
const dm = {
  category: null,
  kind: "dm",
  external_id: "original",
  last_inbound_at: new Date().toISOString(),
  account: { external_id: "creator", platform: "instagram" },
};
const comment = {
  ...dm,
  kind: "comment",
  account: { external_id: "page", platform: "facebook" },
};

it("targets the latest visible incoming DM and includes the preceding conversation", () => {
  expect(
    getReplyTarget({ ...dm, messages: [outbound, inbound] }),
  ).toMatchObject({
    latest: inbound.body,
    history: [{ author: "creator", text: outbound.body }],
  });
  expect(getReplyTarget({ ...dm, messages: [inbound, outbound] })).toBeNull();
  expect(
    getReplyTarget({
      ...dm,
      messages: [inbound, { ...outbound, is_unsent: true }],
    })?.latest,
  ).toBe(inbound.body);
});

it("keys a draft to the incoming message and its visible conversation context", () => {
  const key = getReplyTarget({ ...dm, messages: [inbound] })?.key;
  expect(key).toMatch(/^[a-f0-9]{64}$/);
  expect(
    getReplyTarget({ ...dm, messages: [outbound, inbound] })?.key,
  ).not.toBe(key);
  expect(
    getReplyTarget({
      ...dm,
      messages: [{ ...outbound, is_unsent: true }, inbound],
    })?.key,
  ).toBe(key);
  expect(
    getReplyTarget({ ...dm, messages: [{ ...inbound, id: "other" }] })?.key,
  ).not.toBe(key);
  expect(
    getReplyTarget({ ...dm, messages: [{ ...inbound, body: "Correction" }] })
      ?.key,
  ).not.toBe(key);
});

it("does not draft for spam, unavailable messages, unsent messages or a closed DM window", () => {
  expect(
    getReplyTarget({ ...dm, category: "spam", messages: [inbound] }),
  ).toBeNull();
  expect(
    getReplyTarget({ ...dm, last_inbound_at: null, messages: [inbound] }),
  ).toBeNull();
  for (const message of [
    { ...inbound, is_unsent: true },
    { ...inbound, body: " " },
    { ...inbound, body: "View this message on Instagram." },
  ]) {
    expect(getReplyTarget({ ...dm, messages: [message] })).toBeNull();
  }
});

it("drafts only for the unanswered original public comment, not a nested reply", () => {
  const nested = { ...inbound, external_id: "nested", body: "Great video!" };
  expect(
    getReplyTarget({ ...comment, messages: [inbound, nested] }),
  ).toMatchObject({
    latest: inbound.body,
    comment: true,
    history: [],
  });
  expect(getReplyTarget({ ...comment, messages: [nested] })).toBeNull();
  expect(
    getReplyTarget({ ...comment, messages: [inbound, outbound, nested] }),
  ).toBeNull();
});
