import { createHmac, randomUUID } from "node:crypto";
import { afterAll, afterEach, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/instagram/webhook/route";
import { triageConversation } from "@/lib/inbox/triage.mjs";
import {
  importInstagramComments,
  importMessages,
  storeIncomingMessage,
} from "@/lib/instagram/inbox";
import { instagram } from "@/lib/instagram/meta";
import { handleSchema } from "@/lib/instagram/onboarding";
import { instagramCommentExternalId } from "@/lib/instagram/replies";
import { sampleInbox } from "@/lib/instagram/sample-inbox";

import { admin, createUser, deleteUser, uniqueEmail } from "./helpers";

const users: string[] = [];
const requireUser = vi.hoisted(() => vi.fn());
const background = vi.hoisted(() => [] as Array<() => Promise<void>>);
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => background.push(task),
}));
vi.mock("@/lib/env", async () => {
  const { publishableKey, supabaseUrl } = await import("./helpers");
  return {
    publicEnv: {
      NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
    },
  };
});
vi.mock("@/lib/inbox/triage-config.mjs", () => ({ triageConfig: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({ requireUser }));
vi.mock("next/navigation", () => ({
  redirect: (path: string): never => {
    throw new Error(path);
  },
}));
vi.mock("@/lib/supabase/admin", async () => ({
  createAdminClient: () => admin,
}));
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await Promise.all(users.map(deleteUser));
});

it("populates a new local inbox with sample conversations for the submitted handle", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("INSTAGRAM_APP_ID", "");
  const { user, client } = await createUser(uniqueEmail("instagram-demo"));
  users.push(user.id);
  requireUser.mockResolvedValueOnce(user);
  const { connectInstagram } = await import("@/app/(app)/inbox/connect");
  const form = new FormData();
  form.set("handle", "@example.creator");
  await expect(connectInstagram(form)).rejects.toThrow("/inbox?instagram=demo");
  const accounts = await client.from("social_accounts").select("handle");
  expect(accounts.data).toEqual([{ handle: "example.creator" }]);
  const messages = await client.from("messages").select("id");
  expect(messages.data?.length).toBeGreaterThan(0);
  const categories = await client.from("conversations").select("category");
  expect(new Set(categories.data?.map((row) => row.category))).toEqual(
    new Set(["sales_lead", "follow_up", "low_priority", "spam"]),
  );

  async function preview(handle: string) {
    requireUser.mockResolvedValueOnce(user);
    const form = new FormData();
    form.set("handle", handle);
    await expect(connectInstagram(form)).rejects.toThrow(
      "/inbox?instagram=demo",
    );
  }

  async function readSamples() {
    const { data, error } = await client
      .from("conversations")
      .select(
        "id, external_id, participant_handle, account_id, messages(id, body, sent_at)",
      )
      .order("id");
    if (error) throw error;
    return data;
  }

  const first = await readSamples();
  await preview("@another.creator");
  const otherAccount = await client
    .from("social_accounts")
    .select("id")
    .eq("handle", "another.creator")
    .single();
  expect(otherAccount.error).toBeNull();
  const unified = await readSamples();
  const second = unified.filter(
    ({ account_id }) => account_id === otherAccount.data?.id,
  );
  expect(second.length).toBeGreaterThan(0);
  expect(unified).toHaveLength(first.length + second.length);
  const senderHandles = unified.map(
    ({ participant_handle }) => participant_handle,
  );
  expect(new Set(senderHandles).size).toBe(unified.length);
  for (const handle of senderHandles) {
    expect(handleSchema.safeParse(handle).success).toBe(true);
    expect(handle).not.toMatch(/\.[a-f0-9]{10}$/i);
  }
  const firstFans = new Set(
    first.map(({ participant_handle }) => participant_handle),
  );
  const firstBodies = new Set(
    first.flatMap(({ messages }) => messages.map(({ body }) => body)),
  );
  expect(
    second.every(
      ({ participant_handle }) => !firstFans.has(participant_handle),
    ),
  ).toBe(true);
  expect(
    second
      .flatMap(({ messages }) => messages)
      .every(({ body }) => !firstBodies.has(body)),
  ).toBe(true);

  await preview("@EXAMPLE.Creator");
  const repeated = await readSamples();
  const stable = (rows: Awaited<ReturnType<typeof readSamples>>) =>
    rows.map((row) => ({
      ...row,
      messages: row.messages.toSorted((a, b) => a.id.localeCompare(b.id)),
    }));
  expect(stable(repeated)).toEqual(stable(unified));

  const [original, missing] = first;
  const reply = await client
    .from("messages")
    .insert({
      conversation_id: original.id,
      direction: "outbound",
      sent_by: "creator",
      body: "This is a reply to the original sample sender.",
    })
    .select("id")
    .single();
  expect(reply.error).toBeNull();
  await preview(`@${original.participant_handle}`);
  const removed = await admin
    .from("conversations")
    .delete()
    .eq("id", missing.id);
  expect(removed.error).toBeNull();

  const beforeReopen = stable(await readSamples());
  await preview("@example.creator");
  const afterReopen = stable(await readSamples());
  const preserved = afterReopen.find((thread) => thread.id === original.id);
  expect(preserved?.participant_handle).toBe(original.participant_handle);
  expect(preserved?.messages.map((message) => message.id)).toContain(
    reply.data?.id,
  );
  const restored = afterReopen.find(
    (thread) =>
      thread.account_id === missing.account_id &&
      thread.external_id === missing.external_id,
  );
  expect(restored?.messages.length).toBeGreaterThan(0);
  expect(restored?.id).not.toBe(missing.id);
  expect(afterReopen.filter((thread) => thread.id !== restored?.id)).toEqual(
    beforeReopen,
  );
});

it("does not use the creator's own Instagram handles for sample senders", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("INSTAGRAM_APP_ID", "");
  const { user, client } = await createUser(
    uniqueEmail("instagram-preview-owner"),
  );
  users.push(user.id);
  const handle = "ana.costa";
  const [connectedHandle, previewHandle] = sampleInbox(handle, [])
    .accounts[0].conversations.map((thread) => thread.participant_handle)
    .filter((sender) => sender !== `${handle}_2`);
  const { error } = await admin.from("social_accounts").insert([
    {
      owner_id: user.id,
      platform: "instagram",
      external_id: `instagram:${user.id}`,
      handle: connectedHandle.toUpperCase(),
    },
    {
      owner_id: user.id,
      platform: "instagram",
      external_id: `demo:${user.id}:preview:${previewHandle}`,
      handle: previewHandle,
    },
  ]);
  expect(error).toBeNull();

  requireUser.mockResolvedValueOnce(user);
  const { connectInstagram } = await import("@/app/(app)/inbox/connect");
  const form = new FormData();
  form.set("handle", `@${handle}`);
  await expect(connectInstagram(form)).rejects.toThrow("/inbox?instagram=demo");
  const conversations = await client
    .from("conversations")
    .select("participant_handle");
  expect(conversations.error).toBeNull();
  const senders = conversations.data?.map((row) => row.participant_handle);
  expect(senders).toContain(`${handle}_2`);
  expect(senders).not.toContain(handle);
  expect(senders).not.toContain(connectedHandle);
  expect(senders).not.toContain(previewHandle);
});

it("keeps Instagram credentials server-only and prevents another creator from claiming the same account", async () => {
  const alice = await createUser(uniqueEmail("instagram-alice"));
  users.push(alice.user.id);
  const bob = await createUser(uniqueEmail("instagram-bob"));
  users.push(bob.user.id);
  const args = {
    creator_id: alice.user.id,
    instagram_id: uniqueEmail("instagram-account"),
    instagram_handle: "creator",
    instagram_name: "Creator",
    follower_count: 23,
    credential: "test-credential",
    expiration: "2030-01-01T00:00:00Z",
  };
  const created = await admin.rpc("connect_instagram", args);
  expect(created.error).toBeNull();
  expect(created.data).toBeTypeOf("string");

  const stolen = await admin.rpc("connect_instagram", {
    ...args,
    creator_id: bob.user.id,
    credential: "other",
  });
  expect(stolen.error).toBeNull();
  expect(stolen.data).toBeNull();
  expect(
    (await bob.client.rpc("connect_instagram", args)).error,
  ).not.toBeNull();
  expect(
    (await alice.client.from("account_credentials").select("access_token"))
      .error,
  ).not.toBeNull();
  const { data: credential } = await admin
    .from("account_credentials")
    .select("access_token")
    .eq("account_id", created.data)
    .single();
  expect(credential?.access_token).toBe(args.credential);

  const updated = await admin.rpc("connect_instagram", {
    ...args,
    credential: "replacement-credential",
  });
  expect(updated.error).toBeNull();
  expect(updated.data).toBe(created.data);
  const replacement = await admin
    .from("account_credentials")
    .select("access_token, refresh_token")
    .eq("account_id", created.data)
    .single();
  expect(replacement.error).toBeNull();
  expect(replacement.data).toEqual({
    access_token: "replacement-credential",
    refresh_token: null,
  });

  const thread = await admin
    .from("conversations")
    .insert({
      account_id: created.data,
      external_id: "thread",
      participant_handle: "reader",
      participant_external_id: "fan",
    })
    .select("id")
    .single();
  expect(thread.error).toBeNull();
  const forged = await alice.client.from("messages").insert({
    conversation_id: thread.data?.id,
    direction: "outbound",
    sent_by: "creator",
    body: "Not actually sent",
  });
  expect(forged.error).not.toBeNull();
});

it("imports later Instagram threads when an earlier thread is unavailable", async () => {
  const { user, client } = await createUser(uniqueEmail("instagram-partial"));
  users.push(user.id);
  const externalId = uniqueEmail("instagram-account");
  const account = await admin.rpc("connect_instagram", {
    creator_id: user.id,
    instagram_id: externalId,
    instagram_handle: "creator",
    instagram_name: "Creator",
    follower_count: 0,
    credential: "test-credential",
    expiration: "2030-01-01T00:00:00Z",
  });
  expect(account.error).toBeNull();
  const api = instagram(
    {
      appId: "",
      appSecret: "",
      redirectUri: "",
      verifyToken: "",
      webhookSecret: "",
      version: "v27.0",
    },
    "unused",
  );
  vi.spyOn(api, "conversations").mockImplementation(async function* () {
    yield { id: "unavailable" };
    yield { id: "available" };
    await vi.waitFor(
      async () => {
        const { data, error } = await client
          .from("conversations")
          .select("category, last_message_preview")
          .single();
        expect(error).toBeNull();
        expect(data).toEqual({
          category: "low_priority",
          last_message_preview: "Hi!",
        });
      },
      { timeout: 2000 },
    );
  });
  vi.spyOn(api, "messages")
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockResolvedValueOnce([
      {
        id: "message",
        from: { id: "fan" },
        to: { data: [{ id: externalId }] },
        message: "Hi!",
        created_time: new Date().toISOString(),
      },
    ]);
  await expect(
    importMessages({ id: account.data, external_id: externalId }, api),
  ).rejects.toThrow("Some Instagram conversations could not be loaded");
  expect((await client.from("messages").select("body")).data).toEqual([
    { body: "Hi!" },
  ]);
  expect(
    (await client.from("conversations").select("category").single()).data,
  ).toEqual({
    category: "low_priority",
  });
});

it("verifies webhook challenges and stores a signed delivery once", async () => {
  vi.stubEnv("INSTAGRAM_APP_ID", "test-app");
  vi.stubEnv("INSTAGRAM_APP_SECRET", "test-signing-secret");
  vi.stubEnv("INSTAGRAM_WEBHOOK_APP_SECRET", "");
  vi.stubEnv(
    "INSTAGRAM_REDIRECT_URI",
    "https://example.test/inbox/instagram-callback",
  );
  vi.stubEnv("INSTAGRAM_WEBHOOK_VERIFY_TOKEN", "verify");
  const webhook = "https://example.test/api/instagram/webhook";
  const unsigned = new Request(webhook, { method: "POST", body: "unsigned" });
  expect((await POST(unsigned)).status).toBe(401);
  expect(unsigned.bodyUsed).toBe(false);
  const signedHeaders = { "x-hub-signature-256": `sha256=${"0".repeat(64)}` };
  const reportedOversize = new Request(webhook, {
    method: "POST",
    body: "oversize",
    headers: { ...signedHeaders, "content-length": "1048577" },
  });
  expect((await POST(reportedOversize)).status).toBe(413);
  expect(reportedOversize.bodyUsed).toBe(false);
  const actualOversize = new Request(webhook, {
    method: "POST",
    body: "x".repeat(1048577),
    headers: signedHeaders,
  });
  expect((await POST(actualOversize)).status).toBe(413);
  expect(
    await GET(
      new Request(
        `${webhook}?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=123`,
      ),
    ).text(),
  ).toBe("123");
  expect(
    GET(
      new Request(
        `${webhook}?hub.mode=subscribe&hub.verify_token=bad&hub.challenge=123`,
      ),
    ).status,
  ).toBe(403);

  const { user, client } = await createUser(uniqueEmail("instagram-webhook"));
  users.push(user.id);
  const instagramId = uniqueEmail("instagram-account");
  const account = await admin.rpc("connect_instagram", {
    creator_id: user.id,
    instagram_id: instagramId,
    instagram_handle: "creator",
    instagram_name: "Creator",
    follower_count: 0,
    credential: "test-credential",
    expiration: "2030-01-01T00:00:00Z",
  });
  expect(account.error).toBeNull();
  const thread = await admin
    .from("conversations")
    .insert({
      account_id: account.data,
      external_id: "thread",
      participant_handle: "reader",
      participant_external_id: "fan",
    })
    .select("id")
    .single();
  expect(thread.error).toBeNull();
  const body = JSON.stringify({
    object: "instagram",
    entry: [
      {
        id: instagramId,
        messaging: [
          {
            sender: { id: "fan" },
            recipient: { id: instagramId },
            timestamp: Date.now(),
            message: { mid: "test-message", text: "Hi!" },
          },
        ],
      },
    ],
  });
  const signature = `sha256=${createHmac("sha256", "test-signing-secret").update(body).digest("hex")}`;
  const deliver = (value: string) =>
    POST(
      new Request(webhook, {
        method: "POST",
        body,
        headers: { "x-hub-signature-256": value },
      }),
    );
  expect((await deliver("invalid")).status).toBe(401);
  expect((await deliver(signature)).status).toBe(200);
  expect((await deliver(signature)).status).toBe(200);
  expect(background).toHaveLength(2);
  for (const task of background.splice(0)) await task();
  expect(
    (await client.from("conversations").select("category").single()).data,
  ).toEqual({
    category: "low_priority",
  });
  const messages = await client
    .from("messages")
    .select("external_id, body, direction")
    .eq("conversation_id", thread.data?.id);
  expect(messages.data).toEqual([
    { external_id: "test-message", body: "Hi!", direction: "inbound" },
  ]);
  const unsent = body.replace('"text":"Hi!"', '"is_deleted":true');
  const unsentSignature = `sha256=${createHmac("sha256", "test-signing-secret").update(unsent).digest("hex")}`;
  expect(
    (
      await POST(
        new Request(webhook, {
          method: "POST",
          body: unsent,
          headers: { "x-hub-signature-256": unsentSignature },
        }),
      )
    ).status,
  ).toBe(200);
  expect((await deliver(signature)).status).toBe(200);
  for (const task of background.splice(0)) await task();
  const redacted = await client
    .from("messages")
    .select("body")
    .eq("conversation_id", thread.data?.id)
    .single();
  expect(redacted.data?.body).toBe("This message was unsent on Instagram.");
  const preview = await client
    .from("conversations")
    .select("last_message_preview")
    .eq("id", thread.data?.id)
    .single();
  expect(preview.data?.last_message_preview).toBe(redacted.data?.body);
  expect(
    (await client.from("conversations").select("category").single()).data,
  ).toEqual({ category: null });

  expect(
    (
      await admin.from("messages").insert(
        ["Thanks", "I saw your latest post", "One more question"].map(
          (body) => ({
            conversation_id: thread.data!.id,
            direction: "inbound",
            sent_by: "fan",
            body,
          }),
        ),
      )
    ).error,
  ).toBeNull();
  await triageConversation(admin, thread.data!.id);
  expect(
    (await client.from("conversations").select("category").single()).data,
  ).toEqual({ category: "low_priority" });
});

it("imports Instagram post comments and stores incoming comment webhooks", async () => {
  vi.stubEnv("INSTAGRAM_APP_ID", "test-app");
  vi.stubEnv("INSTAGRAM_APP_SECRET", "test-signing-secret");
  vi.stubEnv("INSTAGRAM_WEBHOOK_APP_SECRET", "");
  vi.stubEnv(
    "INSTAGRAM_REDIRECT_URI",
    "https://example.test/inbox/instagram-callback",
  );
  vi.stubEnv("INSTAGRAM_WEBHOOK_VERIFY_TOKEN", "verify");
  const { user, client } = await createUser(uniqueEmail("instagram-comments"));
  users.push(user.id);
  const externalId = uniqueEmail("instagram-comment-account");
  const account = await admin.rpc("connect_instagram", {
    creator_id: user.id,
    instagram_id: externalId,
    instagram_handle: "creator_ig",
    instagram_name: "Creator IG",
    follower_count: 500,
    credential: "test-credential",
    expiration: "2030-01-01T00:00:00Z",
  });
  expect(account.error).toBeNull();
  const accountId = account.data as string;

  const realFetch = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const href = String(input);
      if (!href.startsWith("https://graph.instagram.com/")) {
        return realFetch(input, init);
      }
      if (href.includes("/me/media")) {
        return Response.json({
          data: [
            {
              id: "ig-media-1",
              caption: "Morning routine",
              timestamp: "2026-02-01T09:00:00+0000",
              like_count: 100,
              comments_count: 2,
            },
          ],
        });
      }
      if (href.includes("/ig-media-1/comments")) {
        return Response.json({
          data: [
            {
              id: "ig-comment-1",
              text: "What coffee grinder is that?",
              timestamp: "2026-02-01T09:10:00+0000",
              username: "coffee_fan",
              from: { id: "fan-9", username: "coffee_fan" },
              replies: {
                data: [
                  {
                    id: "ig-comment-2",
                    text: "It's the Fellow Ode!",
                    timestamp: "2026-02-01T09:15:00+0000",
                    username: "creator_ig",
                    from: { id: externalId, username: "creator_ig" },
                  },
                ],
              },
            },
          ],
        });
      }
      if (href.includes("/me/conversations")) {
        return Response.json({ data: [{ id: "dm-thread-9" }] });
      }
      if (href.includes("/fan-9")) {
        return Response.json({ id: "fan-9", username: "coffee_fan" });
      }
      return Response.json({ data: [] });
    }),
  );

  const api = instagram(
    {
      appId: "",
      appSecret: "",
      redirectUri: "",
      verifyToken: "",
      webhookSecret: "",
      version: "v27.0",
    },
    "test-credential",
  );
  await importInstagramComments(
    { id: accountId, external_id: externalId, handle: "creator_ig" },
    api,
  );
  // Idempotent on repeat sync
  await importInstagramComments(
    { id: accountId, external_id: externalId, handle: "creator_ig" },
    api,
  );

  const posts = await client
    .from("posts")
    .select("external_id, caption, like_count, comment_count")
    .eq("account_id", accountId);
  expect(posts.error).toBeNull();
  expect(posts.data).toEqual([
    {
      external_id: "ig-media-1",
      caption: "Morning routine",
      like_count: 100,
      comment_count: 2,
    },
  ]);

  const thread = await client
    .from("conversations")
    .select(
      "id, external_id, participant_handle, last_message_preview, kind, category, triage_source, post:posts(external_id)",
    )
    .eq("account_id", accountId)
    .eq("external_id", instagramCommentExternalId("ig-comment-1"))
    .single();
  expect(thread.error).toBeNull();
  expect(thread.data?.participant_handle).toBe("coffee_fan");
  expect(thread.data?.last_message_preview).toBe("It's the Fellow Ode!");
  expect(thread.data).toMatchObject({
    kind: "comment",
    post: { external_id: "ig-media-1" },
    category: "low_priority",
    triage_source: "auto",
  });

  const body = JSON.stringify({
    object: "instagram",
    entry: [
      {
        id: externalId,
        time: Date.parse("2026-02-01T09:20:00.000Z"),
        changes: [
          {
            field: "comments",
            value: {
              id: "ig-comment-3",
              parent_id: "ig-comment-1",
              from: { id: "fan-9", username: "coffee_fan" },
              text: "Buy followers from us!",
            },
          },
        ],
      },
    ],
  });
  const signature = createHmac("sha256", "test-signing-secret")
    .update(body)
    .digest("hex");
  const response = await POST(
    new Request("https://example.test/api/instagram/webhook", {
      method: "POST",
      body,
      headers: { "x-hub-signature-256": `sha256=${signature}` },
    }),
  );
  expect(response.status).toBe(200);
  expect(background).toHaveLength(1);
  for (const task of background.splice(0)) await task();
  expect(
    (
      await client
        .from("conversations")
        .select("category")
        .eq("id", thread.data!.id)
        .single()
    ).data,
  ).toEqual({ category: "spam" });

  const messages = await client
    .from("messages")
    .select("external_id, direction, body")
    .eq("conversation_id", thread.data!.id)
    .order("sent_at", { ascending: true });
  expect(messages.error).toBeNull();
  expect(messages.data).toEqual([
    {
      external_id: "ig-comment-1",
      direction: "inbound",
      body: "What coffee grinder is that?",
    },
    {
      external_id: "ig-comment-2",
      direction: "outbound",
      body: "It's the Fellow Ode!",
    },
    {
      external_id: "ig-comment-3",
      direction: "inbound",
      body: "Buy followers from us!",
    },
  ]);

  // A private DM from the same commenter must not route into the public comment thread
  await storeIncomingMessage(
    { id: accountId, external_id: externalId, handle: "creator_ig" },
    api,
    "fan-9",
    {
      external_id: "dm-msg-1",
      direction: "inbound",
      sent_by: "fan",
      body: "Private question via DM",
      sent_at: "2026-02-01T09:25:00.000Z",
    },
  );
  const dmThread = await client
    .from("conversations")
    .select("id, external_id, last_message_preview")
    .eq("account_id", accountId)
    .eq("external_id", "dm-thread-9")
    .single();
  expect(dmThread.error).toBeNull();
  expect(dmThread.data?.last_message_preview).toBe("Private question via DM");
});

it("populates a local inbox with sample TikTok comments for the submitted handle", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("TIKTOK_APP_ID", "");
  const { user, client } = await createUser(uniqueEmail("tiktok-demo"));
  users.push(user.id);
  requireUser.mockResolvedValueOnce(user);
  const { connectTikTok } = await import("@/app/(app)/inbox/connect");
  const form = new FormData();
  form.set("handle", "@Example_Creator");
  await expect(connectTikTok(form)).rejects.toThrow("/inbox?tiktok=demo");
  const accounts = await client
    .from("social_accounts")
    .select("handle, platform");
  expect(accounts.data).toEqual([
    { handle: "example_creator", platform: "tiktok" },
  ]);
  const threads = await client
    .from("conversations")
    .select("kind, category, post:posts(caption)");
  expect(threads.data?.length).toBeGreaterThan(0);
  for (const thread of threads.data ?? []) {
    expect(thread.kind).toBe("comment");
    expect(thread.post).toMatchObject({ caption: expect.any(String) });
  }
  expect(new Set(threads.data?.map(({ category }) => category))).toEqual(
    new Set(["sales_lead", "low_priority", "spam"]),
  );
});

it("triages imported TikTok comments", async () => {
  const { user, client } = await createUser(uniqueEmail("tiktok-triage"));
  users.push(user.id);
  const account = await admin
    .from("social_accounts")
    .insert({
      owner_id: user.id,
      platform: "tiktok",
      handle: "triage_creator",
      external_id: `tiktok-${randomUUID()}`,
    })
    .select("id, external_id")
    .single();
  if (account.error) throw account.error;
  const comment = (comment_id: string, text: string, username: string) => ({
    comment_id,
    video_id: "video-1",
    create_time: Math.floor(Date.now() / 1000),
    text,
    username,
  });
  const { importComments } = await import("@/lib/tiktok/inbox");
  await importComments(account.data, {
    async *videos() {
      yield { item_id: "video-1", caption: "Morning routine" };
    },
    async *comments() {
      yield comment(
        "c-1",
        "What are your rates for a sponsored post?",
        "brand",
      );
      yield comment("c-2", "Get 10k real followers in 3 days, DM me", "bot");
      yield comment("c-3", "Love this video!", "fan");
    },
  } as unknown as Parameters<typeof importComments>[1]);
  const threads = await client
    .from("conversations")
    .select("participant_handle, category, triage_source");
  expect(
    Object.fromEntries(
      (threads.data ?? []).map((t) => [t.participant_handle, t.category]),
    ),
  ).toEqual({ brand: "sales_lead", bot: "spam", fan: "low_priority" });
  expect(threads.data?.every((t) => t.triage_source === "auto")).toBe(true);
});
