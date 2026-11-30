import { afterEach, describe, expect, it, vi } from "vitest";

import { authorizationUrl, exchangeCode, tiktok } from "./api";
import type { TikTokConfig } from "./config";
import { tiktokHandleSchema } from "./onboarding";
import { sampleTikTokInbox } from "./sample-inbox";

vi.mock("server-only", () => ({}));

const config: TikTokConfig = {
  appId: "app",
  appSecret: "secret",
  authorizationUrl: "https://www.tiktok.com/auth?client_key=app",
  redirectUri: "https://example.test/inbox/tiktok-callback",
};

afterEach(() => vi.unstubAllGlobals());

function respond(...bodies: unknown[]) {
  const fetch = vi.fn();
  for (const data of bodies)
    fetch.mockResolvedValueOnce(
      Response.json({ code: 0, message: "OK", data }),
    );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("TikTok handles", () => {
  it.each([
    ["@Creator.Name", "creator.name"],
    ["  ab_1 ", "ab_1"],
  ])("normalizes %s", (input, handle) => {
    expect(tiktokHandleSchema.parse(input)).toBe(handle);
  });

  it.each(["a", "ends.", "has space", "x".repeat(25)])(
    "rejects %s",
    (input) => {
      expect(tiktokHandleSchema.safeParse(input).success).toBe(false);
    },
  );
});

describe("TikTok connection", () => {
  it("adds the state to the configured sign-in link", () => {
    const url = new URL(authorizationUrl(config, "state-1"));
    expect(url.searchParams.get("client_key")).toBe("app");
    expect(url.searchParams.get("state")).toBe("state-1");
  });

  it("exchanges the sign-in code for renewable credentials", async () => {
    const fetch = respond({
      access_token: "access",
      expires_in: 86400,
      open_id: "open-1",
      refresh_token: "refresh",
      refresh_token_expires_in: 31536000,
    });
    const credential = await exchangeCode(config, "code-1");
    expect(credential).toMatchObject({
      token: "access",
      openId: "open-1",
      refreshToken: "refresh",
    });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      client_id: "app",
      auth_code: "code-1",
      grant_type: "authorization_code",
      redirect_uri: config.redirectUri,
    });
  });

  it("treats a non-zero TikTok code as a failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ code: 40001, message: "x" })),
    );
    await expect(exchangeCode(config, "code")).rejects.toThrow();
  });

  it("pages through comments and replies to one", async () => {
    const fetch = respond(
      {
        comments: [
          {
            comment_id: "c1",
            video_id: "v1",
            create_time: "1700000000",
            text: "hi",
          },
        ],
        cursor: 1,
        has_more: true,
      },
      { comments: [], has_more: false },
      { comment_id: "r1", create_time: "1700000100" },
    );
    const api = tiktok("token", "open-1");
    const comments = [];
    for await (const comment of api.comments("v1")) comments.push(comment);
    expect(comments.map((c) => c.comment_id)).toEqual(["c1"]);
    expect(new URL(fetch.mock.calls[1][0]).searchParams.get("cursor")).toBe(
      "1",
    );
    await expect(api.reply("v1", "c1", "thanks")).resolves.toBe("r1");
    expect(fetch.mock.calls[2][1].headers["Access-Token"]).toBe("token");
  });

  it("starts the video list without a cursor and accepts numeric ids", async () => {
    const fetch = respond(
      {
        videos: [{ item_id: "v1" }],
        has_more: false,
      },
      {
        comments: [
          {
            comment_id: 7301,
            video_id: "v1",
            create_time: 1700000000,
            text: "hi",
            reply_list: [
              {
                comment_id: 7302,
                video_id: "v1",
                create_time: 1700000001,
                text: "yo",
              },
            ],
          },
        ],
        has_more: false,
      },
    );
    const api = tiktok("token", "open-1");
    for await (const video of api.videos()) expect(video.item_id).toBe("v1");
    expect(new URL(fetch.mock.calls[0][0]).searchParams.has("cursor")).toBe(
      false,
    );
    const [thread] = await Array.fromAsync(api.comments("v1"));
    expect(thread.comment_id).toBe("7301");
    expect(thread.reply_list?.[0].comment_id).toBe("7302");
  });
});

describe("TikTok sample inbox", () => {
  it("builds TikTok comment threads on sample videos for the handle", () => {
    const [account] = sampleTikTokInbox("creator", []).accounts;
    expect(account).toMatchObject({ platform: "tiktok", handle: "creator" });
    const videoKeys = new Set(account.posts.map((post) => post.key));
    expect(account.conversations.length).toBeGreaterThan(0);
    for (const thread of account.conversations) {
      expect(thread.kind).toBe("comment");
      expect(videoKeys.has(thread.post_key)).toBe(true);
      expect(thread.messages[0].direction).toBe("inbound");
    }
    const handles = account.conversations.map((t) => t.participant_handle);
    expect(new Set(handles).size).toBe(handles.length);
  });

  it("is stable and skips threads that already exist", () => {
    const first = sampleTikTokInbox("creator", []).accounts[0];
    const again = sampleTikTokInbox(
      "creator",
      [],
      new Set(["tiktok-comment-1"]),
    ).accounts[0];
    expect(again.conversations).toEqual(first.conversations.slice(1));
  });
});
