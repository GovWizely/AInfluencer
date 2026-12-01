import { afterEach, expect, it, vi } from "vitest";

import { generateReplyDraft, replyDraftConfig } from "./reply-generator.mjs";

const config = { apiKey: "test-key", model: "test-model" };
const input = {
  latest: "When is the checklist out?",
  category: "low_priority",
  comment: true,
  posts: ["The checklist comes out on Friday."],
  style: ["yep 🙌"],
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function provider(content: string, stopReason = "end_turn") {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      stop_reason: stopReason,
      content: [{ type: "text", text: content }],
      usage: { input_tokens: 40, output_tokens: 18 },
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

it("does not enable the provider without opt-in and a key", () => {
  vi.stubEnv("ENABLE_AI_REPLY_DRAFTS", "false");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  expect(replyDraftConfig()).toBeNull();
  vi.stubEnv("ENABLE_AI_REPLY_DRAFTS", "true");
  vi.stubEnv("ANTHROPIC_API_KEY", " ");
  expect(replyDraftConfig()).toBeNull();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("REPLY_DRAFT_MODEL", config.model);
  expect(replyDraftConfig()).toEqual(config);
});

it("bounds the request and sends style and factual grounding separately", async () => {
  const fetcher = provider(JSON.stringify({ draft: "friday! 🙌" }));
  await expect(
    generateReplyDraft({ ...input, latest: "x".repeat(900) }, config),
  ).resolves.toEqual({
    body: "friday! 🙌",
    usage: { input_tokens: 40, output_tokens: 18 },
  });
  const request = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
  expect(request.model).toBe(config.model);
  expect(request.system).toMatch(/style examples only/);
  expect(request.max_tokens).toBe(180);
  expect(JSON.parse(request.messages[0].content)).toMatchObject({
    latest: "x".repeat(600),
    style: input.style,
    publicPosts: input.posts,
    channel: "public comment",
  });
});

it("rejects truncated or empty drafts and drafts over the storage limit in bytes", async () => {
  provider(JSON.stringify({ draft: "partial" }), "max_tokens");
  await expect(generateReplyDraft(input, config)).rejects.toThrow(
    "Unexpected reply provider response",
  );
  for (const invalid of ["", "🙌".repeat(251)]) {
    provider(JSON.stringify({ draft: invalid }));
    await expect(generateReplyDraft(input, config)).rejects.toThrow(
      "Invalid draft text",
    );
  }
});
