import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";

import { requireUser } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { exchangeCode, tiktok } from "@/lib/tiktok/api";
import { tiktokConfig } from "@/lib/tiktok/config";
import { importComments } from "@/lib/tiktok/inbox";
import {
  tiktokConnectCookie,
  tiktokConnectCookieSchema,
  tiktokInboxUrl,
} from "@/lib/tiktok/onboarding";

export const maxDuration = 300;

export async function GET(request: Request) {
  const user = await requireUser();
  const config = tiktokConfig();
  const params = new URL(request.url).searchParams;
  const jar = await cookies();
  const cookie = jar.get(tiktokConnectCookie);
  jar.delete(tiktokConnectCookie);

  let state: unknown;
  try {
    state = JSON.parse(cookie?.value ?? "");
  } catch {
    redirect(tiktokInboxUrl("expired"));
  }
  const pending = tiktokConnectCookieSchema.safeParse(state);
  if (
    !pending.success ||
    pending.data.ownerId !== user.id ||
    pending.data.state !== params.get("state")
  )
    redirect(tiktokInboxUrl("expired"));
  const { handle } = pending.data;
  if (!config) redirect(tiktokInboxUrl("unavailable", handle));

  const code = params.get("code") ?? params.get("auth_code");
  if (!code) redirect(tiktokInboxUrl("denied", handle));

  let status = "failed";
  try {
    const credential = await exchangeCode(config, code);
    const api = tiktok(credential.token, credential.openId);
    const profile = await api.profile();
    if (profile.username.toLowerCase() !== handle) {
      status = "different";
    } else {
      const { data, error } = await createAdminClient().rpc("connect_tiktok", {
        creator_id: user.id,
        tiktok_id: credential.openId,
        tiktok_handle: profile.username,
        tiktok_name: profile.display_name || profile.username,
        follower_count: profile.followers_count ?? 0,
        credential: credential.token,
        expiration: credential.expiresAt,
        renewal: credential.refreshToken,
      });
      if (error) throw error;
      if (!data) {
        status = "taken";
      } else {
        const account = { id: data, external_id: credential.openId };
        after(async () => {
          try {
            await importComments(account, api);
          } catch {
            console.error("TikTok background comment import did not complete");
          }
        });
        status = "importing";
      }
    }
  } catch {
    console.error("TikTok connection did not complete", { stage: status });
  }
  redirect(tiktokInboxUrl(status, handle));
}
