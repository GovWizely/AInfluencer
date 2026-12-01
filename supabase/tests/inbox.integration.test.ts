import { readFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  getConversation,
  getRecentCreatorReplies,
  listConversations,
} from "@/lib/inbox/queries";
import { getOrGenerateReplyDraft } from "@/lib/inbox/reply-draft-cache";
import { getReplyTarget } from "@/lib/inbox/reply-draft";
import { generateReplyDraft } from "@/lib/inbox/reply-generator.mjs";
import { triageConversation } from "@/lib/inbox/triage.mjs";
import { findOrCreateUser, seedDemo } from "@/scripts/demo/seed.mjs";

import {
  admin,
  anonClient,
  createUser,
  deleteUser,
  uniqueEmail,
} from "./helpers";

const created: string[] = [];
const createClient = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin }));
vi.mock("@/lib/inbox/reply-generator.mjs", { spy: true });

afterAll(async () => {
  await Promise.all(created.map(deleteUser));
});

async function setupUser(label: string) {
  const result = await createUser(uniqueEmail(label));
  created.push(result.user.id);
  return result;
}

const smallFixture = {
  accounts: [
    {
      key: "creator-1",
      handle: "test.creator",
      display_name: "Test Creator",
      bio: "bio",
      followers: 10,
      posts: [
        {
          key: "post-1",
          caption: "hello",
          days_ago: 1,
          like_count: 1,
          comment_count: 0,
        },
      ],
      conversations: [
        {
          key: "thread-1",
          participant_handle: "fan.one",
          participant_name: "Fan One",
          read: false,
          messages: [
            { key: "m1", direction: "inbound", body: "first", minutes_ago: 30 },
            {
              key: "m2",
              direction: "inbound",
              body: "latest",
              minutes_ago: 10,
            },
          ],
        },
      ],
    },
  ],
};

async function conversationFor(ownerId: string) {
  const { data, error } = await admin
    .from("conversations")
    .select(
      "id, last_message_preview, last_inbound_at, read_at, account:social_accounts!inner(owner_id)",
    )
    .eq("account.owner_id", ownerId)
    .single();
  if (error) throw error;
  return data;
}

it("loads the latest 100 messages and displays them oldest to newest", async () => {
  const { user, client } = await setupUser("inbox-long-thread");
  await seedDemo(admin, user.id, smallFixture);
  const thread = await conversationFor(user.id);
  const { error } = await admin.from("messages").insert(
    Array.from({ length: 102 }, (_, n) => ({
      conversation_id: thread.id,
      external_id: `new-${n}`,
      direction: "inbound",
      sent_by: "fan",
      body: `message ${n}`,
      sent_at: new Date(Date.now() + n * 1000).toISOString(),
    })),
  );
  expect(error).toBeNull();
  createClient.mockResolvedValueOnce(client);
  const conversation = await getConversation(thread.id);
  expect(conversation?.messages.map(({ body }) => body)).toEqual(
    Array.from({ length: 100 }, (_, n) => `message ${n + 2}`),
  );
});

it("loads eight same-channel creator replies after excluding newer generated and unsent replies", async () => {
  const { user, client } = await setupUser("inbox-draft-style");
  const { client: outsider } = await setupUser("inbox-draft-outsider");
  const [sample] = smallFixture.accounts;
  await seedDemo(admin, user.id, {
    accounts: [
      sample,
      { ...sample, key: "creator-2", handle: "other.creator" },
    ],
  });
  async function threadFor(handle: string) {
    const { data, error } = await client
      .from("conversations")
      .select("id, account_id, kind, account:social_accounts!inner(handle)")
      .eq("account.handle", handle)
      .single();
    if (error) throw error;
    return data;
  }
  const [primary, other] = await Promise.all([
    threadFor(sample.handle),
    threadFor("other.creator"),
  ]);

  const timestamp = (n: number) =>
    new Date(Date.now() + n * 1000).toISOString();
  const generated = Array.from({ length: 9 }, (_, n) => ({
    conversation_id: primary.id,
    target_key: `key ${n}`,
    body: `generated ${n}`,
  }));
  expect((await admin.from("reply_drafts").insert(generated)).error).toBeNull();
  expect((await client.from("reply_drafts").select("body")).data).toHaveLength(
    9,
  );
  expect((await outsider.from("reply_drafts").select("body")).data).toEqual([]);
  expect(
    (
      await client.from("reply_drafts").insert({
        conversation_id: primary.id,
        target_key: "forged",
        body: "forged",
      })
    ).error?.code,
  ).toBe("42501");
  const { error } = await admin.from("messages").insert([
    ...Array.from({ length: 9 }, (_, n) => ({
      conversation_id: primary.id,
      direction: "outbound",
      sent_by: "creator",
      body: `reply ${n}`,
      sent_at: timestamp(n),
      is_unsent: false,
    })),
    ...generated.map(({ conversation_id, body }, n) => ({
      conversation_id,
      direction: "outbound",
      sent_by: "creator",
      body,
      sent_at: timestamp(n + 12),
      is_unsent: false,
    })),
    {
      conversation_id: other.id,
      direction: "outbound",
      sent_by: "creator",
      body: "other account",
      sent_at: timestamp(10),
      is_unsent: false,
    },
    {
      conversation_id: primary.id,
      direction: "outbound",
      sent_by: "creator",
      body: "unsent reply",
      sent_at: timestamp(11),
      is_unsent: true,
    },
  ]);
  expect(error).toBeNull();
  createClient.mockResolvedValueOnce(client);
  expect(
    await getRecentCreatorReplies(primary.account_id, primary.kind),
  ).toEqual(Array.from({ length: 8 }, (_, n) => `reply ${8 - n}`));
  createClient.mockResolvedValueOnce(outsider);
  expect(
    await getRecentCreatorReplies(primary.account_id, primary.kind),
  ).toEqual([]);
  createClient.mockResolvedValueOnce(client);
  expect(
    await getRecentCreatorReplies(primary.account_id, "unrelated"),
  ).toEqual([]);

  const messages = await admin
    .from("messages")
    .update({ is_unsent: true, body: "This message was unsent on Instagram." })
    .eq("conversation_id", primary.id)
    .eq("direction", "inbound");
  expect(messages.error).toBeNull();
  expect((await client.from("reply_drafts").select("body")).data).toEqual([]);
  const resync = await admin
    .from("messages")
    .update({ body: "generated 8" })
    .eq("conversation_id", primary.id)
    .eq("body", "generated 8");
  expect(resync.error).toBeNull();
  createClient.mockResolvedValueOnce(client);
  expect(
    await getRecentCreatorReplies(primary.account_id, primary.kind),
  ).toEqual(Array.from({ length: 8 }, (_, n) => `reply ${8 - n}`));
});

it.each([
  ["reuses the draft across concurrent opens", false],
  [
    "purges cached drafts and discards in-flight results when an earlier message is unsent",
    true,
  ],
])("%s", async (_, unsend) => {
  const { user, client } = await setupUser("inbox-draft-cache");
  await seedDemo(admin, user.id, smallFixture);
  const thread = await conversationFor(user.id);
  createClient.mockResolvedValueOnce(client);
  const conversation = (await getConversation(thread.id))!;
  const target = getReplyTarget(conversation)!;
  expect(target.latest).toBe("latest");
  const config = { apiKey: "unused", model: "mock" };
  const expected = { body: "Try starting by the window." };
  const generation =
    Promise.withResolvers<Awaited<ReturnType<typeof generateReplyDraft>>>();
  const started = Promise.withResolvers<void>();
  const generate = vi.mocked(generateReplyDraft).mockImplementationOnce(() => {
    started.resolve();
    return generation.promise;
  });
  generate.mockClear();
  createClient
    .mockResolvedValueOnce(client)
    .mockResolvedValueOnce(client)
    .mockResolvedValueOnce(client);
  const first = getOrGenerateReplyDraft(conversation, target, config);
  await Promise.race([
    started.promise,
    first.then(() => {
      throw new Error("Finished before calling the provider");
    }),
  ]);
  let concurrent;
  try {
    concurrent = await getOrGenerateReplyDraft(conversation, target, config);
    if (unsend) {
      expect(
        (
          await admin.from("reply_drafts").insert({
            conversation_id: thread.id,
            target_key: "earlier-draft",
            body: "Earlier private text",
          })
        ).error,
      ).toBeNull();
      expect(
        (
          await admin
            .from("messages")
            .update({
              body: "This message was unsent on Instagram.",
              is_unsent: true,
            })
            .eq("id", conversation.messages[0].id)
        ).error,
      ).toBeNull();
      const drafts = await client
        .from("reply_drafts")
        .select("body")
        .eq("conversation_id", thread.id);
      expect(drafts.error).toBeNull();
      expect(drafts.data).toEqual([]);
    }
  } finally {
    generation.resolve({
      ...expected,
      usage: { input_tokens: 20, output_tokens: 10 },
    });
  }
  expect(concurrent).toEqual({ pending: true });
  await expect(first).resolves.toEqual(unsend ? null : expected);
  if (unsend) createClient.mockResolvedValueOnce(client);
  await expect(
    getOrGenerateReplyDraft(conversation, target, config),
  ).resolves.toEqual(unsend ? null : expected);
  expect(generate).toHaveBeenCalledTimes(1);
});

it("reclassifies new inbound messages but preserves a creator's move", async () => {
  const { user, client } = await setupUser("inbox-triage");
  const { client: otherClient } = await setupUser("inbox-triage-other");
  await seedDemo(admin, user.id, smallFixture);
  const thread = await conversationFor(user.id);

  async function triageFields() {
    const { data, error } = await client
      .from("conversations")
      .select("category, triage_source, triage_pending, triage_reason")
      .eq("id", thread.id)
      .single();
    expect(error).toBeNull();
    return data;
  }

  const move = {
    target_conversation_id: thread.id,
    target_category: "follow_up",
  };
  expect((await otherClient.rpc("move_inbox_conversation", move)).data).toBe(
    false,
  );
  expect(
    (await anonClient().rpc("move_inbox_conversation", move)).error,
  ).not.toBeNull();
  expect(
    (
      await client
        .from("conversations")
        .update({
          category: "spam",
          triage_reason: "Not allowed",
        })
        .eq("id", thread.id)
    ).error?.code,
  ).toBe("42501");
  expect(await triageFields()).toMatchObject({
    category: "low_priority",
    triage_source: "auto",
    triage_pending: false,
  });

  // The oldest inbound message arrives after the rest of the thread.
  expect(
    (
      await admin.from("messages").insert({
        conversation_id: thread.id,
        direction: "inbound",
        sent_by: "fan",
        body: "Can I pay for mentoring?",
        sent_at: "2020-01-01T00:00:00Z",
      })
    ).error,
  ).toBeNull();
  expect((await triageFields())?.triage_pending).toBe(true);
  expect(await triageConversation(admin, thread.id)).toBe(true);
  expect(await triageFields()).toMatchObject({
    category: "sales_lead",
    triage_source: "auto",
    triage_pending: false,
  });

  expect((await client.rpc("move_inbox_conversation", move)).data).toBe(true);
  expect(
    (
      await admin.from("messages").insert({
        conversation_id: thread.id,
        direction: "inbound",
        sent_by: "fan",
        body: "Want 10K real followers in 7 days?",
      })
    ).error,
  ).toBeNull();
  expect(await triageConversation(admin, thread.id)).toBe(false);
  expect(await triageFields()).toEqual({
    category: "follow_up",
    triage_source: "manual",
    triage_pending: false,
    triage_reason: "You moved this conversation here.",
  });
});

it("keeps outbound-only threads visible alongside a full page of sorted threads", async () => {
  const { user, client } = await setupUser("inbox-unsorted");
  const { data: account, error: accountError } = await admin
    .from("social_accounts")
    .insert({
      owner_id: user.id,
      platform: "instagram",
      external_id: user.id,
      handle: "creator",
    })
    .select("id")
    .single();
  expect(accountError).toBeNull();

  const { data: threads, error: threadError } = await admin
    .from("conversations")
    .insert(
      Array.from({ length: 201 }, (_, index) => ({
        account_id: account!.id,
        external_id: `thread-${index}`,
        participant_handle: "reader",
        category: index === 200 ? null : "low_priority",
      })),
    )
    .select("id, category");
  expect(threadError).toBeNull();
  const unsorted = threads!.find(({ category }) => category === null);
  expect(
    (
      await admin.from("messages").insert({
        conversation_id: unsorted!.id,
        direction: "outbound",
        sent_by: "creator",
        body: "Hello!",
      })
    ).error,
  ).toBeNull();

  createClient.mockResolvedValueOnce(client);
  const all = await listConversations();
  expect(all).toHaveLength(201);
  expect(all).toContainEqual(
    expect.objectContaining({ id: unsorted!.id, category: null }),
  );

  createClient.mockResolvedValueOnce(client);
  const filtered = await listConversations({
    accountId: account!.id,
    platform: "instagram",
    category: "unsorted",
  });
  expect(filtered.map(({ id }) => id)).toEqual([unsorted!.id]);
});

describe("inbox RLS", () => {
  let alice: Awaited<ReturnType<typeof setupUser>>;
  let bob: Awaited<ReturnType<typeof setupUser>>;
  let aliceConversation: string;
  let bobConversation: string;

  beforeAll(async () => {
    alice = await setupUser("inbox-alice");
    bob = await setupUser("inbox-bob");
    await seedDemo(admin, alice.user.id, smallFixture);
    await seedDemo(admin, bob.user.id, smallFixture);
    aliceConversation = (await conversationFor(alice.user.id)).id;
    bobConversation = (await conversationFor(bob.user.id)).id;
  });

  it("keeps the conversation summary in sync with messages", async () => {
    const conversation = await conversationFor(alice.user.id);
    expect(conversation.last_message_preview).toBe("latest");
    expect(conversation.last_inbound_at).not.toBeNull();
    expect(conversation.read_at).toBeNull();
  });

  it("only shows a user their own accounts, posts, conversations and messages", async () => {
    for (const table of [
      "social_accounts",
      "posts",
      "conversations",
    ] as const) {
      const { data, error } = await alice.client.from(table).select("id");
      expect(error).toBeNull();
      expect(data).toHaveLength(1);
    }
    const { data: messages } = await alice.client
      .from("messages")
      .select("conversation_id");
    expect(messages).toHaveLength(2);
    expect(
      messages?.every((m) => m.conversation_id === aliceConversation),
    ).toBe(true);

    const { data: other } = await alice.client
      .from("messages")
      .select("id")
      .eq("conversation_id", bobConversation);
    expect(other).toEqual([]);
  });

  it("lets a user reply in their own conversation", async () => {
    const { error } = await alice.client.from("messages").insert({
      conversation_id: aliceConversation,
      direction: "outbound",
      sent_by: "creator",
      body: "thanks!",
    });
    expect(error).toBeNull();

    const conversation = await conversationFor(alice.user.id);
    expect(conversation.last_message_preview).toBe("thanks!");
    expect(conversation.read_at).not.toBeNull();
  });

  it("rejects replies in another user's conversation", async () => {
    const { error } = await alice.client.from("messages").insert({
      conversation_id: bobConversation,
      direction: "outbound",
      sent_by: "creator",
      body: "sneaky",
    });
    expect(error?.code).toBe("42501");
  });

  it("rejects inbound messages from users", async () => {
    const { error } = await alice.client.from("messages").insert({
      conversation_id: aliceConversation,
      direction: "inbound",
      sent_by: "fan",
      body: "fake fan message",
    });
    expect(error?.code).toBe("42501");
  });

  it("rejects backdated replies", async () => {
    const { error } = await alice.client.from("messages").insert({
      conversation_id: aliceConversation,
      direction: "outbound",
      sent_by: "creator",
      body: "from the past",
      sent_at: "2000-01-01T00:00:00Z",
    });
    expect(error?.code).toBe("42501");
  });

  it("lets a user mark only their own conversations read", async () => {
    const readAt = new Date().toISOString();
    const own = await alice.client
      .from("conversations")
      .update({ read_at: readAt })
      .eq("id", aliceConversation)
      .select("id");
    expect(own.error).toBeNull();
    expect(own.data).toHaveLength(1);

    const other = await alice.client
      .from("conversations")
      .update({ read_at: readAt })
      .eq("id", bobConversation)
      .select("id");
    expect(other.data).toEqual([]);
    expect((await conversationFor(bob.user.id)).read_at).toBeNull();
  });

  it("does not let users edit or delete conversation data", async () => {
    const rename = await alice.client
      .from("conversations")
      .update({ participant_name: "changed" })
      .eq("id", aliceConversation);
    expect(rename.error?.code).toBe("42501");

    const accountUpdate = await alice.client
      .from("social_accounts")
      .update({ followers: 1_000_000 })
      .eq("owner_id", alice.user.id);
    expect(accountUpdate.error?.code).toBe("42501");

    const remove = await alice.client
      .from("messages")
      .delete()
      .eq("conversation_id", aliceConversation);
    expect(remove.error?.code).toBe("42501");

    const accountInsert = await alice.client.from("social_accounts").insert({
      owner_id: alice.user.id,
      platform: "instagram",
      external_id: "x",
      handle: "x",
    });
    expect(accountInsert.error?.code).toBe("42501");
  });

  it("hides everything from signed-out visitors", async () => {
    for (const table of [
      "social_accounts",
      "posts",
      "conversations",
      "messages",
    ] as const) {
      const { data, error } = await anonClient().from(table).select("id");
      expect(data ?? []).toEqual([]);
      if (error) expect(error.code).toBe("42501");
    }
  });
});

describe("seedDemo", () => {
  const fixture = JSON.parse(
    readFileSync("supabase/fixtures/demo-instagram.json", "utf8"),
  );

  it("sorts sales leads first and spam last and combines category, platform and account", async () => {
    const { user, client } = await setupUser("inbox-filters");
    await seedDemo(admin, user.id, { accounts: fixture.accounts.slice(1, 3) });

    createClient.mockResolvedValueOnce(client);
    const all = await listConversations();
    expect(all.at(0)?.category).toBe("sales_lead");
    expect(all.at(-1)?.category).toBe("spam");
    const accountId = all[0].account.id;
    const sales = all.filter(({ category }) => category === "sales_lead");
    expect(new Set(sales.map(({ account }) => account.id)).size).toBe(2);

    createClient.mockResolvedValueOnce(client);
    const filtered = await listConversations({
      accountId,
      platform: "instagram",
      category: "sales_lead",
    });
    expect(filtered).toEqual(
      sales.filter(({ account }) => account.id === accountId),
    );
  });

  it("is idempotent and keeps user replies", async () => {
    const { user, created: isNew } = await findOrCreateUser(
      admin,
      uniqueEmail("seed"),
    );
    created.push(user.id);
    expect(isNew).toBe(true);

    const first = await seedDemo(admin, user.id, fixture);
    const counts = async () => {
      const result: Record<string, number> = {};
      const { data: accounts } = await admin
        .from("social_accounts")
        .select("id")
        .eq("owner_id", user.id);
      const ids = (accounts ?? []).map((a) => a.id);
      result.accounts = ids.length;
      for (const table of ["posts", "conversations"] as const) {
        const { count } = await admin
          .from(table)
          .select("id", { count: "exact", head: true })
          .in("account_id", ids);
        result[table] = count ?? 0;
      }
      const { count } = await admin
        .from("messages")
        .select("id, conversation:conversations!inner(account_id)", {
          count: "exact",
          head: true,
        })
        .in("conversation.account_id", ids);
      result.messages = count ?? 0;
      return result;
    };

    expect(await counts()).toEqual(first);

    const { data: thread } = await admin
      .from("conversations")
      .select("id, account:social_accounts!inner(owner_id)")
      .eq("account.owner_id", user.id)
      .limit(1)
      .single();
    await admin.from("messages").insert({
      conversation_id: thread!.id,
      direction: "outbound",
      sent_by: "creator",
      body: "manual reply",
    });

    await seedDemo(admin, user.id, fixture);
    expect(await counts()).toEqual({ ...first, messages: first.messages + 1 });

    const again = await findOrCreateUser(admin, user.email!.toUpperCase());
    expect(again).toMatchObject({ created: false, user: { id: user.id } });
  });
});
