import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { GET } from "./route";

const { runScheduledSync } = vi.hoisted(() => ({
  runScheduledSync: vi.fn(),
}));

vi.mock("@/lib/social/sync", () => ({ runScheduledSync }));

function request(authorization?: string) {
  return new Request("http://localhost/api/cron/social-sync", {
    headers: authorization ? { authorization } : {},
  });
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "cron-secret");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb-secret");
  runScheduledSync.mockReset();
});

afterEach(() => vi.unstubAllEnvs());

it("is unavailable until a cron secret is configured", async () => {
  vi.stubEnv("CRON_SECRET", "");
  expect((await GET(request("Bearer "))).status).toBe(503);
  expect(runScheduledSync).not.toHaveBeenCalled();
});

it("rejects requests without the cron secret", async () => {
  expect((await GET(request())).status).toBe(401);
  expect((await GET(request("Bearer wrong-secret"))).status).toBe(401);
  expect(runScheduledSync).not.toHaveBeenCalled();
});

it("runs the scheduled sync and reports the outcome counts", async () => {
  const summary = {
    ok: 2,
    skipped: 0,
    reconnect: 1,
    rate_limited: 1,
    failed: 0,
  };
  runScheduledSync.mockResolvedValue(summary);
  const response = await GET(request("Bearer cron-secret"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(summary);
  expect(runScheduledSync).toHaveBeenCalledWith({ budgetMs: 240_000 });
});

it("fails without details when the sync can't run", async () => {
  runScheduledSync.mockRejectedValue(new Error("database unavailable"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await GET(request("Bearer cron-secret"));
  expect(response.status).toBe(500);
  expect(await response.text()).toBe("");
});
