import { beforeEach, describe, expect, it, vi } from "vitest";

import { triageConversation } from "../../lib/inbox/triage.mjs";
import { seedDemo } from "./seed.mjs";

vi.mock("../../lib/inbox/triage.mjs", () => ({
  triageConversation: vi.fn(),
}));

const triage = vi.mocked(triageConversation);
const claude = { apiKey: "test-key" };

function setup(count: number) {
  const fixture = {
    accounts: [
      {
        posts: [],
        conversations: Array.from({ length: count }, (_, i) => ({
          key: `thread-${i}`,
          messages: [{ key: "message", direction: "inbound", minutes_ago: 1 }],
        })),
      },
    ],
  };
  const written = new Set<string>();
  const admin = {
    from: (table: string) => ({
      upsert: (
        row: { external_id: string } | { conversation_id: string }[],
      ) => {
        if (table === "messages" && Array.isArray(row)) {
          written.add(row[0].conversation_id);
          return { error: null };
        }
        if (Array.isArray(row)) throw new Error("Unexpected bulk upsert");
        return { select: () => ({ data: [{ id: row.external_id }] }) };
      },
    }),
  };
  return { admin, fixture, written };
}

describe("demo seed sorting", () => {
  beforeEach(() => {
    triage.mockReset().mockResolvedValue(true);
  });

  it("reports completed threads and keeps at most eight sorts in flight", async () => {
    const { admin, fixture, written } = setup(11);
    const onProgress = vi.fn();
    const release = Promise.withResolvers<void>();
    triage.mockImplementation(async (_, id) => {
      expect(written.has(id)).toBe(true);
      await release.promise;
      return true;
    });

    const result = seedDemo(admin, "owner", fixture, 0, claude, onProgress);
    await vi.waitFor(() => expect(triage).toHaveBeenCalledTimes(8));
    expect(onProgress.mock.calls).toEqual([[0, 11]]);
    release.resolve();

    await expect(result).resolves.toEqual({
      accounts: 1,
      posts: 0,
      conversations: 11,
      messages: 11,
    });
    expect(triage.mock.calls.map(([, id]) => id)).toEqual([...written]);
    expect(onProgress.mock.calls).toEqual(
      Array.from({ length: 12 }, (_, completed) => [completed, 11]),
    );
  });

  it("does not report progress for an empty Claude sort or a keyword-only seed", async () => {
    const onProgress = vi.fn();
    const empty = setup(0);
    await seedDemo(empty.admin, "owner", empty.fixture, 0, claude, onProgress);
    expect(triage).not.toHaveBeenCalled();

    const keywords = setup(1);
    await seedDemo(
      keywords.admin,
      "owner",
      keywords.fixture,
      0,
      {},
      onProgress,
    );
    expect(triage).toHaveBeenCalledExactlyOnceWith(
      keywords.admin,
      "thread-0",
      {},
    );
    expect(onProgress).not.toHaveBeenCalled();
  });

  it("propagates sorting errors without claiming the whole sort finished", async () => {
    const { admin, fixture } = setup(9);
    const onProgress = vi.fn();
    const error = new Error("read failed");
    triage.mockRejectedValueOnce(error);

    await expect(
      seedDemo(admin, "owner", fixture, 0, claude, onProgress),
    ).rejects.toThrow(error);
    expect(triage).toHaveBeenCalledTimes(8);
    expect(onProgress).not.toHaveBeenCalledWith(9, 9);
  });
});
