import { readFileSync } from "node:fs";

import { categories, categorySchema } from "../lib/inbox/categories.mjs";
import { classifyThread } from "../lib/inbox/triage.mjs";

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

for (const { conversations } of fixture.accounts) {
  for (const thread of conversations) {
    const expected = categorySchema.parse(thread.expected_category);
    const inbound = thread.messages
      .filter(({ direction }) => direction === "inbound")
      .sort((a, b) => a.minutes_ago - b.minutes_ago)
      .map(({ body }) => body);
    const actual = (await classifyThread(inbound))?.category;
    if (!actual) throw new Error(`No classification for ${thread.key}`);
    matrix[expected][actual]++;
    total++;
    if (expected === actual) correct++;
  }
}
console.log(
  `Rules accuracy: ${correct}/${total} (${((100 * correct) / total).toFixed(1)}%)`,
);
console.log("Rows: expected category; columns: assigned category");
console.table(matrix);
