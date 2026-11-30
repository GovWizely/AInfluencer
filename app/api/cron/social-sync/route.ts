import { timingSafeEqual } from "node:crypto";

import { runScheduledSync } from "@/lib/social/sync";

export const maxDuration = 300;

const budgetMs = 240_000;

function authorized(request: Request, secret: string) {
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !process.env.SUPABASE_SECRET_KEY)
    return new Response(null, { status: 503 });
  if (!authorized(request, secret)) return new Response(null, { status: 401 });

  try {
    return Response.json(await runScheduledSync({ budgetMs }));
  } catch {
    console.error("Scheduled social sync could not run");
    return new Response(null, { status: 500 });
  }
}
