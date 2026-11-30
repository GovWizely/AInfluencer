import { beforeEach, expect, it, vi } from "vitest";

import { GET } from "./route";

const ownerId = "332c3203-3aef-42df-8a83-dbc2e0399775";
const state = "6f1c7f0e-2f4b-4c9b-9a52-6a1d9f0b7e11";
const verifier = "A".repeat(43);
const { cookie, exchangeCode, channelForHandle, rpc, importComments } =
  vi.hoisted(() => ({
    cookie: vi.fn(),
    exchangeCode: vi.fn(),
    channelForHandle: vi.fn(),
    rpc: vi.fn(),
    importComments: vi.fn(),
  }));

vi.mock("next/navigation", () => ({
  redirect: (path: string): never => {
    throw new Error(path);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: cookie, delete: vi.fn() }),
}));
vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: ownerId }),
}));
vi.mock("@/lib/youtube/config", () => ({ youtubeConfig: () => ({}) }));
vi.mock("@/lib/youtube/inbox", () => ({
  importYouTubeComments: importComments,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/youtube/google", () => ({
  exchangeCode,
  youtube: () => ({
    channelForHandle,
    ownedChannels: async () => [
      {
        id: "owned-channel",
        snippet: { title: "Video Studio" },
        statistics: { subscriberCount: 25 },
      },
    ],
  }),
}));

function callback(callbackState: string) {
  return new Request(
    `https://example.test/inbox/youtube-callback?code=code&state=${callbackState}`,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  cookie.mockReturnValue({
    value: JSON.stringify({ state, ownerId, handle: "video.studio", verifier }),
  });
  exchangeCode.mockResolvedValue({
    accessToken: "access",
    refreshToken: "refresh",
    expiresAt: "2030-01-01T00:00:00Z",
  });
});

it("rejects a callback with the wrong state before exchanging the code", async () => {
  await expect(GET(callback("invalid"))).rejects.toThrow(
    "/inbox?youtube=expired",
  );
  expect(exchangeCode).not.toHaveBeenCalled();
});

it("does not store credentials if the requested handle isn't owned by the signed-in channel", async () => {
  channelForHandle.mockResolvedValue("another-channel");
  await expect(GET(callback(state))).rejects.toThrow(
    "/inbox?youtube=different&youtubeHandle=video.studio",
  );
  expect(rpc).not.toHaveBeenCalled();
});

it("stores the matching channel and imports its comments before opening the inbox", async () => {
  channelForHandle.mockResolvedValue("owned-channel");
  rpc.mockResolvedValue({ data: "account-id", error: null });
  await expect(GET(callback(state))).rejects.toThrow(
    "/inbox?youtube=connected&youtubeHandle=video.studio&platform=youtube&account=account-id",
  );
  expect(exchangeCode).toHaveBeenCalledWith({}, "code", verifier);
  expect(channelForHandle).toHaveBeenCalledWith("video.studio");
  expect(rpc).toHaveBeenCalledWith(
    "connect_youtube",
    expect.objectContaining({
      creator_id: ownerId,
      channel_id: "owned-channel",
      credential: "access",
      refresh_credential: "refresh",
    }),
  );
  expect(importComments).toHaveBeenCalledWith(
    { id: "account-id", external_id: "owned-channel" },
    expect.anything(),
  );
});
