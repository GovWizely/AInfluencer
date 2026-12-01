import { describe, expect, it } from "vitest";

import { groupConversations, type Conversation } from "./senders";

function thread(id: string, changes: Partial<Conversation> = {}): Conversation {
  return {
    id,
    kind: "dm",
    participant_handle: "brightlamp.studio",
    participant_name: "BrightLamp",
    participant_external_id: null,
    last_message_at: "2026-11-30T12:00:00Z",
    last_inbound_at: "2026-11-30T12:00:00Z",
    last_message_preview: "Could you send your rates?",
    read_at: "2026-11-30T13:00:00Z",
    category: "sales_lead",
    account: { id: "maya", handle: "maya", platform: "instagram" },
    ...changes,
  };
}

describe("groupConversations", () => {
  it("shows BrightLamp once across accounts, kinds, and categories without losing threads", () => {
    const lead = thread("lead");
    const anotherSender = thread("other", { participant_handle: "another" });
    const recent = thread("follow-up", {
      kind: "comment",
      category: "follow_up",
      participant_handle: "@BrightLamp.Studio",
      account: { id: "dani", handle: "dani", platform: "instagram" },
      last_message_at: "2026-11-30T16:00:00Z",
      read_at: null,
    });
    const spam = thread("spam", { category: "spam" });
    const groups = groupConversations([lead, anotherSender, recent, spam]);

    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      category: "sales_lead",
      latest: recent,
      unreadCount: 1,
      conversations: [recent, lead, spam],
    });
    expect(groups[1].conversations).toEqual([anotherSender]);
    expect(lead.category).toBe("sales_lead");
    expect(spam.category).toBe("spam");
  });

  it("keeps matching display names with different usernames or platforms separate", () => {
    expect(
      groupConversations([
        thread("instagram"),
        thread("different-handle", { participant_handle: "brightlamp.other" }),
        thread("tiktok", {
          account: { id: "tiktok", handle: "maya", platform: "tiktok" },
        }),
      ]),
    ).toHaveLength(3);
  });

  it("uses YouTube channel IDs rather than non-unique display names", () => {
    const youtube = {
      id: "youtube",
      handle: "maya",
      platform: "youtube" as const,
    };
    const groups = groupConversations([
      thread("one", { account: youtube, participant_external_id: "channel-1" }),
      thread("two", { account: youtube, participant_external_id: "channel-2" }),
      thread("renamed", {
        account: { ...youtube, id: "another-account" },
        participant_external_id: "channel-1",
        participant_handle: "new name",
      }),
    ]);
    expect(groups.map((group) => group.conversations.map((c) => c.id))).toEqual(
      [["one", "renamed"], ["two"]],
    );
  });

  it.each([false, true])(
    "joins a missing username to a known author ID (reverse: %s)",
    (reverse) => {
      const known = thread("known", { participant_external_id: "fan-1" });
      const missing = thread("missing", {
        participant_external_id: "fan-1",
        participant_handle: "Instagram user",
        participant_name: null,
      });
      const renamed = thread("renamed", {
        participant_external_id: "fan-1",
        participant_handle: "brightlamp.new",
      });
      const conversations = reverse
        ? [missing, renamed, known]
        : [known, renamed, missing];
      const groups = groupConversations(conversations);
      expect(groups).toHaveLength(1);
      expect(groups[0].conversations).toHaveLength(3);
    },
  );

  it("does not conflate Facebook Page-scoped sender IDs or unidentified people", () => {
    const facebook = {
      id: "page-1",
      handle: "maya",
      platform: "facebook" as const,
    };
    const groups = groupConversations([
      thread("page-one", {
        account: facebook,
        participant_external_id: "sender",
      }),
      thread("page-two", {
        account: { ...facebook, id: "page-2" },
        participant_external_id: "sender",
      }),
      thread("unknown-one", { account: facebook }),
      thread("unknown-two", { account: facebook }),
      thread("placeholder-one", { participant_handle: "Instagram user" }),
      thread("placeholder-two", { participant_handle: "Instagram user" }),
    ]);
    expect(groups).toHaveLength(6);
  });

  it.each([false, true])(
    "links renamed authors to ID-less rows across accounts (reverse: %s)",
    (reverse) => {
      const conversations = [
        thread("new-with-id", {
          participant_external_id: "fan-1",
          participant_handle: "brightlamp.new",
        }),
        thread("old-with-id", { participant_external_id: "fan-1" }),
        thread("new-without-id", {
          participant_handle: "brightlamp.new",
          account: { id: "dani", handle: "dani", platform: "instagram" },
        }),
        thread("old-without-id"),
      ];
      const groups = groupConversations(
        reverse ? conversations.toReversed() : conversations,
      );
      expect(groups).toHaveLength(1);
      expect(groups[0].conversations).toHaveLength(4);
    },
  );

  it("handles no conversations and null timestamps without marking a group unread", () => {
    expect(groupConversations([])).toEqual([]);
    const old = thread("no-date", {
      last_message_at: null,
      last_inbound_at: null,
    });
    const recent = thread("recent");
    const [group] = groupConversations([old, recent]);
    expect(group.latest).toBe(recent);
    expect(group.unreadCount).toBe(0);
    expect(group.conversations).toEqual([recent, old]);
  });

  it("does not preview a newer spam thread outside Spam for a mixed sender", () => {
    const lead = thread("lead");
    const spam = thread("spam", {
      category: "spam",
      last_message_at: "2026-11-30T16:00:00Z",
      last_message_preview: "Buy fake followers now",
    });
    const [mixed] = groupConversations([lead, spam]);
    expect(mixed.latest).toBe(lead);
    expect(mixed.conversations).toEqual([spam, lead]);
    const [spamOnly] = groupConversations([spam]);
    expect(spamOnly.latest).toBe(spam);
  });

  it("compares instants rather than timestamp text for preview and child ordering", () => {
    const whole = thread("whole", { last_message_at: "2026-11-30T12:00:00Z" });
    const fractional = thread("fractional", {
      last_message_at: "2026-11-30T12:00:00.500Z",
    });
    const earlierWithOffset = thread("offset", {
      last_message_at: "2026-11-30T14:00:00+03:00",
    });
    const [group] = groupConversations([whole, earlierWithOffset, fractional]);
    expect(group.latest).toBe(fractional);
    expect(group.conversations).toEqual([fractional, whole, earlierWithOffset]);
  });

  it("never merges different author IDs through a reused username", () => {
    const original = thread("original", {
      participant_external_id: "original-owner",
    });
    const renamed = thread("renamed", {
      participant_external_id: "original-owner",
      participant_handle: "brightlamp.new",
    });
    const newOwner = thread("new-owner", {
      participant_external_id: "new-owner",
    });
    const ambiguous = thread("no-id");
    const groups = groupConversations([original, renamed, newOwner, ambiguous]);
    expect(groups.map((group) => group.conversations.map((c) => c.id))).toEqual(
      [["original", "renamed"], ["new-owner"], ["no-id"]],
    );
  });

  it("keeps the known sender label when the latest webhook omits a username", () => {
    const known = thread("known", { participant_external_id: "fan" });
    const missing = thread("missing", {
      participant_external_id: "fan",
      participant_handle: "Instagram user",
      participant_name: null,
      last_message_at: "2026-11-30T16:00:00Z",
    });
    const [group] = groupConversations([known, missing]);
    expect(group.latest).toBe(missing);
    expect(group.participant).toBe(known);
  });

  it("joins the same username across recipient-scoped Instagram IDs", () => {
    const groups = groupConversations([
      thread("maya", { participant_external_id: "maya-scoped-fan" }),
      thread("dani", {
        participant_external_id: "dani-scoped-fan",
        account: { id: "dani", handle: "dani", platform: "instagram" },
      }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].conversations).toHaveLength(2);
  });

  it("does not mistake the same raw recipient-scoped ID for a global author", () => {
    expect(
      groupConversations([
        thread("maya", { participant_external_id: "scoped-fan" }),
        thread("dani", {
          participant_external_id: "scoped-fan",
          participant_handle: "someone.else",
          account: { id: "dani", handle: "dani", platform: "instagram" },
        }),
      ]),
    ).toHaveLength(2);
  });

  it.each([false, true])(
    "rejects conflicting IDs across a rename chain (reverse: %s)",
    (reverse) => {
      const dani = {
        id: "dani",
        handle: "dani",
        platform: "instagram" as const,
      };
      const conversations = [
        thread("maya-old", { participant_external_id: "maya-fan" }),
        thread("maya-new", {
          participant_external_id: "maya-fan",
          participant_handle: "brightlamp.new",
        }),
        thread("dani-old", {
          account: dani,
          participant_external_id: "dani-fan",
        }),
        thread("dani-new", {
          account: dani,
          participant_external_id: "different-dani-fan",
          participant_handle: "brightlamp.new",
        }),
      ];
      const groups = groupConversations(
        reverse ? conversations.toReversed() : conversations,
      );
      expect(groups).toHaveLength(3);
      expect(
        groups.find((group) =>
          group.conversations.some((c) => c.id === "maya-old"),
        )?.conversations,
      ).toHaveLength(2);
    },
  );
});
