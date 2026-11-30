import { existsSync, readFileSync } from "node:fs";

import { categories, categorySchema } from "../lib/inbox/categories.mjs";
import {
  defaultTriageModel,
  triageConfig,
} from "../lib/inbox/triage-config.mjs";
import { classifyThread } from "../lib/inbox/triage.mjs";

const live = process.argv.includes("--live");
if (live && existsSync(".env.local")) process.loadEnvFile(".env.local");
const config = live ? triageConfig() : undefined;
if (live && !config?.apiKey) {
  console.error("Set ANTHROPIC_API_KEY before running triage:eval --live.");
  process.exit(1);
}
const label = live ? `Live (${config.model || defaultTriageModel})` : "Rules";

const fixture = JSON.parse(
  readFileSync(
    new URL("../supabase/fixtures/demo-instagram.json", import.meta.url),
    "utf8",
  ),
);
const matrix = Object.fromEntries(
  categories.map((expected) => [
    expected,
    Object.fromEntries(categories.map((actual) => [actual, 0])),
  ]),
);
let correct = 0;
let total = 0;
let fallbacks = 0;

for (const { conversations } of fixture.accounts) {
  for (const thread of conversations) {
    const expected = categorySchema.parse(thread.expected_category);
    const inbound = thread.messages
      .filter(({ direction }) => direction === "inbound")
      .sort((a, b) => a.minutes_ago - b.minutes_ago)
      .map(({ body }) => body);
    const result = await classifyThread(inbound, config);
    if (!result) throw new Error(`No classification for ${thread.key}`);
    const { category: actual, source } = result;
    if (live && source === "rules") fallbacks++;
    matrix[expected][actual]++;
    total++;
    if (expected === actual) correct++;
  }
}
console.log(
  `${label} accuracy: ${correct}/${total} (${((100 * correct) / total).toFixed(1)}%)`,
);
if (live) {
  console.log(`Keyword fallbacks: ${fallbacks}/${total}`);
  if (fallbacks) process.exitCode = 1;
}
console.log("Rows: expected category; columns: assigned category");
console.table(matrix);
