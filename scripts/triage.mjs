import { existsSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";

import { triageConfig } from "../lib/inbox/triage-config.mjs";
import { triageConversation } from "../lib/inbox/triage.mjs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error(
    "Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY before running triage.",
  );
  process.exit(1);
}
const admin = createClient(url, key, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const config = triageConfig();

let processed = 0;
let lastId;
for (;;) {
  let query = admin
    .from("conversations")
    .select("id")
    .eq("triage_pending", true)
    .order("id")
    .limit(100);
  if (lastId) query = query.gt("id", lastId);
  const { data, error } = await query;
  if (error) throw error;
  if (!data.length) break;
  for (const { id } of data) {
    if (await triageConversation(admin, id, config)) processed++;
    lastId = id;
  }
}
console.log(`Processed ${processed} pending conversations.`);
