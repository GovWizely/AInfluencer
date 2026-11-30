"use server";

import { randomUUID } from "node:crypto";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import { facebookConfig, facebookSampleAvailable } from "@/lib/facebook/config";
import {
  importFacebookComments,
  seedFacebookSample,
} from "@/lib/facebook/inbox";
import { authorizationUrl, facebook } from "@/lib/facebook/meta";
import {
  connectCookie,
  handleSchema,
  inboxUrl,
} from "@/lib/facebook/onboarding";
import { isDemoAccount } from "@/lib/instagram/replies";
import { readAccountCredentials } from "@/lib/social/credentials";
import { createClient } from "@/lib/supabase/server";

export async function connectFacebook(form: FormData) {
  const user = await requireUser();
  const handle = handleSchema.safeParse(form.get("handle"));
  if (!handle.success) redirect(inboxUrl("invalid"));

  const config = facebookConfig();
  if (!config) {
    if (!facebookSampleAvailable())
      redirect(inboxUrl("unavailable", handle.data));
    let accountId;
    try {
      accountId = await seedFacebookSample(user.id, handle.data);
    } catch {
      redirect(inboxUrl("failed", handle.data));
    }
    redirect(inboxUrl("demo", handle.data, accountId));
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
    authorizationUrl(config, state, form.get("rerequest") === "true").href,
  );
}

export async function refreshFacebookComments(form: FormData) {
  await requireUser();
  const id = z.uuid().safeParse(form.get("account"));
  if (!id.success) redirect("/inbox");
  const config = facebookConfig();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("social_accounts")
    .select("id, external_id, handle")
    .eq("id", id.data)
    .eq("platform", "facebook")
    .maybeSingle();
  if (error || !data || isDemoAccount(data.external_id)) redirect("/inbox");
  if (!config) redirect(inboxUrl("unavailable", data.handle, data.id));

  let status = "refreshed";
  try {
    const credential = await readAccountCredentials(data.id);
    if (!credential) {
      status = "reconnect";
    } else {
      await importFacebookComments(
        data,
        facebook(config, credential.accessToken),
      );
    }
  } catch {
    status = "importFailed";
  }
  redirect(inboxUrl(status, data.handle, data.id));
}
