import { afterEach, expect, it, vi } from "vitest";

import {
  authorizationUrl,
  exchangeCode,
  refreshAccess,
  youtube,
} from "./google";
import { commentRow } from "./inbox";
import { connectCookieSchema, handleSchema } from "./onboarding";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({}));

const config = {
  clientId: "test-client",
  clientSecret: "test-secret",
  redirectUri: "http://127.0.0.1:3000/inbox/youtube-callback",
};
const verifier = "A".repeat(43);
const publishedAt = "2026-11-25T12:00:00Z";

afterEach(() => vi.unstubAllGlobals());

it("normalizes handles without accepting URLs or separators at the ends", () => {
  expect(handleSchema.parse(" @Studio-Clips ")).toBe("studio-clips");
  expect(handleSchema.parse("@映像")).toBe("映像");
  for (const invalid of [
    "",
    "@",
    "@channel-",
    "youtube.com/@channel",
    "bad handle",
  ]) {
    expect(handleSchema.safeParse(invalid).success).toBe(false);
  }
  expect(
    connectCookieSchema.safeParse({ state: "wrong", verifier }).success,
  ).toBe(false);
});

it("requests offline access with YouTube comment permissions and a PKCE challenge", () => {
  const url = authorizationUrl(config, "pending-state", verifier);
  expect(url.origin).toBe("https://accounts.google.com");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    scope: "https://www.googleapis.com/auth/youtube.force-ssl",
    state: "pending-state",
    access_type: "offline",
    redirect_uri: config.redirectUri,
    code_challenge: "DwBzhbb51LfusnSGBa_hqYSgo7-j8BTQnip4TOnlzRo",
    code_challenge_method: "S256",
  });
});

it("uses the verifier to exchange the code and keeps the refresh token server-side", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        access_token: "first",
        refresh_token: "refresh",
        expires_in: 3600,
      }),
    )
    .mockResolvedValueOnce(
      Response.json({ access_token: "second", expires_in: 3600 }),
    );
  vi.stubGlobal("fetch", fetch);
  expect(await exchangeCode(config, "code", verifier)).toEqual({
    accessToken: "first",
    refreshToken: "refresh",
    expiresAt: expect.any(String),
  });
  expect(await refreshAccess(config, "refresh")).toEqual({
    accessToken: "second",
    expiresAt: expect.any(String),
  });
  expect(
    fetch.mock.calls.map(([, options]) => Object.fromEntries(options.body)),
  ).toMatchObject([
    { grant_type: "authorization_code", code_verifier: verifier, code: "code" },
    { grant_type: "refresh_token", refresh_token: "refresh" },
  ]);
});

it("loads channel comment threads and writes replies under the top-level comment", async () => {
  const top = {
    id: "comment-1",
    snippet: { textDisplay: "Excellent!", publishedAt },
  };
  const reply = {
    id: "comment-2",
    snippet: {
      textOriginal: "Thanks!",
      publishedAt,
      authorChannelId: { value: "channel" },
    },
  };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ items: [{ snippet: { topLevelComment: top } }] }),
    )
    .mockResolvedValueOnce(Response.json(reply));
  vi.stubGlobal("fetch", fetch);
  const api = youtube("access");
  const [thread] = await api.threads("channel");
  expect(commentRow(thread.snippet.topLevelComment, "channel")).toMatchObject({
    direction: "inbound",
    body: "Excellent!",
  });
  expect(
    commentRow(await api.reply(top.id, "Thanks!"), "channel"),
  ).toMatchObject({
    direction: "outbound",
    body: "Thanks!",
  });
  const [[threadsUrl], [replyUrl, options]] = fetch.mock.calls;
  expect(threadsUrl.pathname).toBe("/youtube/v3/commentThreads");
  expect(threadsUrl.searchParams.get("allThreadsRelatedToChannelId")).toBe(
    "channel",
  );
  expect(threadsUrl.searchParams.get("textFormat")).toBe("plainText");
  expect(replyUrl.pathname).toBe("/youtube/v3/comments");
  expect(JSON.parse(options.body)).toEqual({
    snippet: { parentId: top.id, textOriginal: "Thanks!" },
  });
});
