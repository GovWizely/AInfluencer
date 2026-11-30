"use server";

import { randomUUID } from "node:crypto";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import { publicEnv } from "@/lib/env";
import { instagramConfig } from "@/lib/instagram/config";
import { importInstagramComments } from "@/lib/instagram/inbox";
import {
  authorizationUrl,
  instagram,
  isInstagramPermissionError,
} from "@/lib/instagram/meta";
import {
  connectCookie,
  handleSchema,
  inboxUrl,
} from "@/lib/instagram/onboarding";
import { isDemoAccount } from "@/lib/instagram/replies";
import { seedSampleInbox } from "@/lib/instagram/sample-inbox";
import { readAccountCredentials } from "@/lib/social/credentials";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { authorizationUrl as tiktokAuthorizationUrl } from "@/lib/tiktok/api";
import { tiktokConfig } from "@/lib/tiktok/config";
import {
  tiktokConnectCookie,
  tiktokHandleSchema,
  tiktokInboxUrl,
} from "@/lib/tiktok/onboarding";
import { seedSampleTikTokInbox } from "@/lib/tiktok/sample-inbox";
import { isLocalSupabaseUrl } from "@/scripts/demo/seed.mjs";

function canPreview() {
  return (
    process.env.NODE_ENV === "development" &&
    !!process.env.SUPABASE_SECRET_KEY &&
    isLocalSupabaseUrl(publicEnv.NEXT_PUBLIC_SUPABASE_URL)
  );
}

export async function connectInstagram(form: FormData) {
  const user = await requireUser();
  const handle = handleSchema.safeParse(form.get("handle"));
  if (!handle.success) redirect(inboxUrl("invalid"));

  const config = instagramConfig();
  if (!config) {
    if (canPreview()) {
      try {
        await seedSampleInbox(createAdminClient(), user.id, handle.data);
      } catch {
        redirect(inboxUrl("failed", handle.data));
      }
      redirect(inboxUrl("demo"));
    }
    redirect(inboxUrl("unavailable", handle.data));
  }

  const state = randomUUID();
  (await cookies()).set(
    connectCookie,
    JSON.stringify({ state, ownerId: user.id, handle: handle.data }),
    {
      httpOnly: true,
      secure: config.redirectUri.startsWith("https:"),
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    },
  );
  redirect(
    authorizationUrl(config, state, form.get("forceReauth") === "true").href,
  );
}

export async function refreshInstagramComments(form: FormData) {
  await requireUser();
  const id = z.uuid().safeParse(form.get("account"));
  if (!id.success) redirect("/inbox");
  const config = instagramConfig();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("social_accounts")
    .select("id, external_id, handle")
    .eq("id", id.data)
    .eq("platform", "instagram")
    .maybeSingle();
  if (error || !data || isDemoAccount(data.external_id)) redirect("/inbox");
  if (!config) redirect(inboxUrl("unavailable", data.handle));

  let status = "refreshed";
  try {
    const credential = await readAccountCredentials(data.id);
    if (
      !credential?.expiresAt ||
      Date.parse(credential.expiresAt) <= Date.now()
    ) {
      status = "reconnect";
    } else {
      await importInstagramComments(
        data,
        instagram(config, credential.accessToken, data.external_id),
      );
    }
  } catch (error) {
    status = isInstagramPermissionError(error) ? "reconnect" : "commentsFailed";
  }
  redirect(inboxUrl(status, data.handle));
}

export async function connectTikTok(form: FormData) {
  const user = await requireUser();
  const handle = tiktokHandleSchema.safeParse(form.get("handle"));
  if (!handle.success) redirect(tiktokInboxUrl("invalid"));

  const config = tiktokConfig();
  if (!config) {
    if (canPreview()) {
      try {
        await seedSampleTikTokInbox(createAdminClient(), user.id, handle.data);
      } catch {
        redirect(tiktokInboxUrl("failed", handle.data));
      }
      redirect(tiktokInboxUrl("demo"));
    }
    redirect(tiktokInboxUrl("unavailable", handle.data));
  }

  const state = randomUUID();
  (await cookies()).set(
    tiktokConnectCookie,
    JSON.stringify({ state, ownerId: user.id, handle: handle.data }),
    {
      httpOnly: true,
      secure: config.redirectUri.startsWith("https:"),
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    },
  );
  redirect(tiktokAuthorizationUrl(config, state));
}
