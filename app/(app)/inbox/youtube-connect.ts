"use server";

import { randomBytes, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { youtubeConfig, youtubeSampleAvailable } from "@/lib/youtube/config";
import { authorizationUrl, YouTubeReconnectError } from "@/lib/youtube/google";
import {
  importYouTubeComments,
  seedYouTubeSample,
  youtubeForAccount,
} from "@/lib/youtube/inbox";
import {
  connectCookie,
  handleSchema,
  inboxUrl,
} from "@/lib/youtube/onboarding";

export async function connectYouTube(form: FormData) {
  const user = await requireUser();
  const handle = handleSchema.safeParse(form.get("handle"));
  if (!handle.success) redirect(inboxUrl("invalid"));

  const config = youtubeConfig();
  if (!config) {
    if (!youtubeSampleAvailable())
      redirect(inboxUrl("unavailable", handle.data));
    let accountId;
    try {
      accountId = await seedYouTubeSample(user.id, handle.data);
    } catch {
      redirect(inboxUrl("failed", handle.data));
    }
    redirect(inboxUrl("demo", handle.data, accountId));
  }

  const state = randomUUID();
  const verifier = randomBytes(32).toString("base64url");
  (await cookies()).set(
    connectCookie,
    JSON.stringify({ state, verifier, ownerId: user.id, handle: handle.data }),
    {
      httpOnly: true,
      secure: config.redirectUri.startsWith("https:"),
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    },
  );
  redirect(authorizationUrl(config, state, verifier).href);
}

export async function refreshYouTubeComments(form: FormData) {
  await requireUser();
  const id = z.uuid().safeParse(form.get("account"));
  if (!id.success) redirect("/inbox");
  const config = youtubeConfig();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("social_accounts")
    .select("id, external_id, handle")
    .eq("id", id.data)
    .eq("platform", "youtube")
    .maybeSingle();
  if (error || !data || data.external_id.startsWith("demo:"))
    redirect("/inbox");
  if (!config) redirect(inboxUrl("unavailable", data.handle, data.id));

  let status = "refreshed";
  try {
    await importYouTubeComments(data, await youtubeForAccount(data.id, config));
  } catch (error) {
    status =
      error instanceof YouTubeReconnectError ? "reconnect" : "importFailed";
  }
  redirect(inboxUrl(status, data.handle, data.id));
}
