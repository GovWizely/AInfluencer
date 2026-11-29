import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { disconnectAccount } from "./actions";

const { createClient, instagramConfig, readAccountCredentials, refresh } =
  vi.hoisted(() => ({
    createClient: vi.fn(),
    instagramConfig: vi.fn(),
    readAccountCredentials: vi.fn(),
    refresh: vi.fn(),
  }));
const ownerId = "7f607f63-0d89-4c70-ab40-d147e474815d";
const accountId = "a27d73fe-e0ae-43bd-8e81-6a7de1fc80ba";
const instagramAccount = { platform: "instagram", external_id: "12345" };

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: ownerId }),
}));
vi.mock("@/lib/instagram/config", () => ({ instagramConfig }));
vi.mock("@/lib/social/credentials", () => ({ readAccountCredentials }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));

function mockAccounts(account: typeof instagramAccount | null) {
  const ownerLookup = vi.fn().mockReturnValue({
    maybeSingle: async () => ({ data: account, error: null }),
  });
  const accountLookup = vi.fn().mockReturnValue({ eq: ownerLookup });
  const ownerDelete = vi.fn().mockResolvedValue({ error: null });
  const accountDelete = vi.fn().mockReturnValue({ eq: ownerDelete });
  const from = vi.fn().mockReturnValue({
    select: () => ({ eq: accountLookup }),
    delete: () => ({ eq: accountDelete }),
  });
  createClient.mockResolvedValue({ from });
  return { accountLookup, ownerLookup, accountDelete, ownerDelete };
}

beforeEach(() => {
  instagramConfig.mockReturnValue({ version: "v27.0" });
  readAccountCredentials.mockResolvedValue({ accessToken: "test-access" });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("stops delivery at Meta before deleting the owned account", async () => {
  const { accountLookup, ownerLookup, accountDelete, ownerDelete } =
    mockAccounts(instagramAccount);
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ success: true }));
  vi.stubGlobal("fetch", fetchMock);

  await expect(disconnectAccount(accountId)).resolves.toEqual({ error: null });

  expect(accountLookup).toHaveBeenCalledWith("id", accountId);
  expect(ownerLookup).toHaveBeenCalledWith("owner_id", ownerId);
  expect(readAccountCredentials).toHaveBeenCalledWith(accountId);
  expect(fetchMock).toHaveBeenCalledWith(
    new URL("https://graph.instagram.com/v27.0/12345/subscribed_apps"),
    expect.objectContaining({
      method: "DELETE",
      headers: { Authorization: "Bearer test-access" },
    }),
  );
  expect(fetchMock.mock.invocationCallOrder[0]).toBeLessThan(
    accountDelete.mock.invocationCallOrder[0],
  );
  expect(accountDelete).toHaveBeenCalledWith("id", accountId);
  expect(ownerDelete).toHaveBeenCalledWith("owner_id", ownerId);
  expect(refresh).toHaveBeenCalledOnce();
});

it("still deletes locally when Meta rejects the request", async () => {
  const { ownerDelete } = mockAccounts(instagramAccount);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(null, { status: 403 })),
  );

  await expect(disconnectAccount(accountId)).resolves.toEqual({ error: null });

  expect(warn).toHaveBeenCalledWith(
    "Instagram message delivery could not be disabled",
    { accountId },
  );
  expect(ownerDelete).toHaveBeenCalledWith("owner_id", ownerId);
});

it.each([
  [
    "a sample account",
    { ...instagramAccount, external_id: "demo:sample" },
    true,
  ],
  ["another provider", { ...instagramAccount, platform: "facebook" }, true],
  ["Instagram is not configured", instagramAccount, false],
  ["no owned account matches", null, true],
] as const)("skips Meta when %s", async (_, account, configured) => {
  const { ownerDelete } = mockAccounts(account);
  if (!configured) instagramConfig.mockReturnValue(null);
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);

  await expect(disconnectAccount(accountId)).resolves.toEqual({ error: null });

  expect(readAccountCredentials).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(ownerDelete).toHaveBeenCalledWith("owner_id", ownerId);
});
