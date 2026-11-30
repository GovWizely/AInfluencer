import { afterEach, expect, it, vi } from "vitest";

import {
  importFacebookComments,
  seedFacebookSample,
} from "@/lib/facebook/inbox";
import { facebook } from "@/lib/facebook/meta";

import { admin, createUser, uniqueEmail } from "./helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", async () => ({
  createAdminClient: () => admin,
}));

const users: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  while (users.length) {
    const id = users.pop();
    if (id) await admin.auth.admin.deleteUser(id);
  }
});

it("stores Facebook Page credentials server-only and blocks takeover or forged sends", async () => {
  const alice = await createUser(uniqueEmail("fb-alice"));
  const bob = await createUser(uniqueEmail("fb-bob"));
  users.push(alice.user.id, bob.user.id);

  const args = {
    creator_id: alice.user.id,
    page_id: uniqueEmail("fb-page"),
    page_handle: "studiocoffee",
    page_name: "Studio Coffee",
    follower_count: 1500,
    credential: "page-access-token-1",
  };
  const created = await admin.rpc("connect_facebook", args);
  expect(created.error).toBeNull();
  expect(created.data).toBeTypeOf("string");

  // Another user cannot take over the same Facebook Page
  const stolen = await admin.rpc("connect_facebook", {
    ...args,
    creator_id: bob.user.id,
    credential: "other-token",
  });
  expect(stolen.error).toBeNull();
  expect(stolen.data).toBeNull();

  // Authenticated clients cannot call connect_facebook or read credentials
  expect((await bob.client.rpc("connect_facebook", args)).error).not.toBeNull();
  expect(
    (await alice.client.from("account_credentials").select("access_token"))
      .error,
  ).not.toBeNull();

  // Same owner can reconnect and rotate token
  const updated = await admin.rpc("connect_facebook", {
    ...args,
    credential: "page-access-token-2",
  });
  expect(updated.error).toBeNull();
  expect(updated.data).toBe(created.data);

  const stored = await admin
    .from("account_credentials")
    .select("access_token")
    .eq("account_id", created.data)
    .single();
  expect(stored.error).toBeNull();
  expect(stored.data?.access_token).toBe("page-access-token-2");

  // RLS blocks Bob from seeing Alice's Page
  const bobAccounts = await bob.client
    .from("social_accounts")
    .select("id")
    .eq("id", created.data);
  expect(bobAccounts.error).toBeNull();
  expect(bobAccounts.data).toEqual([]);
});

it("imports Facebook Page posts and comments into the unified inbox", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  const { user, client } = await createUser(uniqueEmail("fb-import"));
  users.push(user.id);
  const pageId = uniqueEmail("fb-page-id");
  const connected = await admin.rpc("connect_facebook", {
    creator_id: user.id,
    page_id: pageId,
    page_handle: "studiocoffee",
    page_name: "Studio Coffee",
    follower_count: 850,
    credential: "page-token",
  });
  expect(connected.error).toBeNull();
  const accountId = connected.data as string;

  const realFetch = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const href = String(input);
      if (!href.startsWith("https://graph.facebook.com/")) {
        return realFetch(input, init);
      }
      if (href.includes("/posts")) {
        return Response.json({
          data: [
            {
              id: `${pageId}_post1`,
              message: "Spring menu is live!",
              created_time: "2026-03-01T14:00:00+0000",
              likes: { summary: { total_count: 25 } },
              comments: { summary: { total_count: 2 } },
            },
          ],
        });
      }
      if (href.includes("/comments")) {
        return Response.json({
          data: [
            {
              id: "fb-comment-1",
              message: "Are you open on Sundays?",
              created_time: "2026-03-01T14:05:00+0000",
              from: { id: "reader-1", name: "Jordan Lee" },
              comments: {
                data: [
                  {
                    id: "fb-comment-2",
                    message: "Yes, 8am to 4pm!",
                    created_time: "2026-03-01T14:10:00+0000",
                    from: { id: pageId, name: "Studio Coffee" },
                  },
                ],
              },
            },
          ],
        });
      }
      return Response.json({ data: [] });
    }),
  );

  const api = facebook(
    { appId: "", appSecret: "", redirectUri: "", version: "v27.0" },
    "page-token",
  );
  await importFacebookComments({ id: accountId, external_id: pageId }, api);
  // Idempotent on repeat import
  await importFacebookComments({ id: accountId, external_id: pageId }, api);

  const posts = await client
    .from("posts")
    .select("external_id, caption, like_count, comment_count")
    .eq("account_id", accountId);
  expect(posts.error).toBeNull();
  expect(posts.data).toEqual([
    {
      external_id: `${pageId}_post1`,
      caption: "Spring menu is live!",
      like_count: 25,
      comment_count: 2,
    },
  ]);

  const conversations = await client
    .from("conversations")
    .select(
      "id, external_id, participant_name, last_message_preview, kind, category, triage_source, post:posts(external_id)",
    )
    .eq("account_id", accountId);
  expect(conversations.error).toBeNull();
  expect(conversations.data).toHaveLength(1);
  expect(conversations.data?.[0].participant_name).toBe("Jordan Lee");
  expect(conversations.data?.[0].last_message_preview).toBe("Yes, 8am to 4pm!");
  expect(conversations.data?.[0]).toMatchObject({
    kind: "comment",
    post: { external_id: `${pageId}_post1` },
    category: "low_priority",
    triage_source: "auto",
  });

  const messages = await client
    .from("messages")
    .select("external_id, direction, body")
    .eq("conversation_id", conversations.data![0].id)
    .order("sent_at", { ascending: true });
  expect(messages.error).toBeNull();
  expect(messages.data).toEqual([
    {
      external_id: "fb-comment-1",
      direction: "inbound",
      body: "Are you open on Sundays?",
    },
    {
      external_id: "fb-comment-2",
      direction: "outbound",
      body: "Yes, 8am to 4pm!",
    },
  ]);
});

it("classifies sample Facebook comments without calling Claude and keeps replies local", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  const { user, client } = await createUser(uniqueEmail("fb-sample"));
  users.push(user.id);

  const realFetch = globalThis.fetch;
  const requestClaude = vi.fn(() =>
    Promise.resolve(new Response(null, { status: 503 })),
  );
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).startsWith("https://api.anthropic.com/")
      ? requestClaude()
      : realFetch(input, init),
  );

  const firstId = await seedFacebookSample(user.id, "my.page");
  const secondId = await seedFacebookSample(user.id, "my.page");
  expect(secondId).toBe(firstId);
  expect(requestClaude).not.toHaveBeenCalled();

  const conversations = await client
    .from("conversations")
    .select("id, kind, category, triage_source")
    .eq("account_id", firstId);
  expect(conversations.error).toBeNull();
  expect(conversations.data).toHaveLength(3);
  for (const thread of conversations.data!) {
    expect(thread).toMatchObject({
      kind: "comment",
      category: "low_priority",
      triage_source: "auto",
    });
  }

  const reply = await client.from("messages").insert({
    conversation_id: conversations.data![0].id,
    direction: "outbound",
    sent_by: "creator",
    body: "Sample Facebook reply",
  });
  expect(reply.error).toBeNull();
});
