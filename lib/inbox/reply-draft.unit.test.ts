import { expect, it } from "vitest";

import { makeReplyDraft, replyDraftContext } from "./reply-draft";

const inbound = {
  direction: "inbound",
  body: "What's your setup? I'd love to know!",
  is_unsent: false,
  external_id: "original",
};
const outbound = { ...inbound, direction: "outbound", external_id: "answer" };
const dm = { category: null, comment: false };
const comment = {
  category: null,
  comment: true,
  originalCommentId: "original",
};

it("targets the most recent incoming DM if it still needs an answer", () => {
  expect(replyDraftContext([outbound, inbound], dm)).toBe("question");
  expect(replyDraftContext([inbound, outbound], dm)).toBeNull();
  expect(
    replyDraftContext([inbound, { ...outbound, is_unsent: true }], dm),
  ).toBe("question");
  expect(replyDraftContext([inbound], { ...dm, category: "sales_lead" })).toBe(
    "lead",
  );
});

it("skips spam, deleted-only, and unavailable messages", () => {
  expect(replyDraftContext([inbound], { ...dm, category: "spam" })).toBeNull();
  expect(replyDraftContext([{ ...inbound, is_unsent: true }], dm)).toBeNull();
  expect(
    replyDraftContext(
      [{ ...inbound, body: "View this comment on TikTok." }],
      dm,
    ),
  ).toBeNull();
  expect(replyDraftContext([], dm)).toBeNull();
});

it("uses the original public comment and skips it if it is missing or already answered", () => {
  const nested = { ...inbound, external_id: "nested", body: "Great video!" };
  expect(replyDraftContext([inbound, nested], comment)).toBe("question");
  expect(replyDraftContext([nested], comment)).toBeNull();
  expect(replyDraftContext([inbound, outbound, nested], comment)).toBeNull();
  expect(replyDraftContext([nested], { category: null, comment: true })).toBe(
    "appreciation",
  );
});

it("matches repeated tone cues without copying personal details", () => {
  expect(
    makeReplyDraft("appreciation", [
      "Hey, Jules! 🙌",
      "Thanks, Casey! 🙌",
      "You too!",
    ]),
  ).toBe("Aw, thanks so much! 🙌");
  expect(
    makeReplyDraft("question", ["Hello, Jules.", "Thank you, Casey."]),
  ).toBe("Thank you for your question.");
  expect(makeReplyDraft("general", ["Hey, Jules! 🙌"])).toBe(
    "Thanks for reaching out.",
  );
  expect(makeReplyDraft("lead", [])).toBe(
    "Thanks for reaching out. Could you share a few more details?",
  );
});

it("does not learn a creator's voice from unchanged suggestions", () => {
  const acceptedDrafts = [
    makeReplyDraft("question", []),
    makeReplyDraft("lead", []),
    makeReplyDraft("appreciation", ["Hey, Jules! 🙌", "Thanks, Casey! 🙌"]),
  ];
  expect(makeReplyDraft("appreciation", acceptedDrafts)).toBe(
    "Thanks for the kind words.",
  );
  expect(
    makeReplyDraft("question", [
      ...acceptedDrafts,
      "Hello, Jules.",
      "Thank you, Casey.",
    ]),
  ).toBe("Thank you for your question.");
});
