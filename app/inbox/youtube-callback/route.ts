import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { youtubeConfig } from "@/lib/youtube/config";
import { exchangeCode, youtube } from "@/lib/youtube/google";
import { importYouTubeComments } from "@/lib/youtube/inbox";
import {
  connectCookie,
  connectCookieSchema,
  inboxUrl,
} from "@/lib/youtube/onboarding";

export async function GET(request: Request) {
  const user = await requireUser();
  const params = new URL(request.url).searchParams;
  const jar = await cookies();
  const cookie = jar.get(connectCookie);
  jar.delete(connectCookie);

  let state: unknown;
  try {
    state = JSON.parse(cookie?.value ?? "");
  } catch {
    redirect(inboxUrl("expired"));
  }
  const pending = connectCookieSchema.safeParse(state);
  if (
    !pending.success ||
    pending.data.ownerId !== user.id ||
    pending.data.state !== params.get("state")
  )
    redirect(inboxUrl("expired"));

  const { handle, verifier } = pending.data;
  const config = youtubeConfig();
  const code = params.get("code");
  if (!config) redirect(inboxUrl("unavailable", handle));
  if (!code) redirect(inboxUrl("denied", handle));

  let status = "failed";
  let accountId: string | undefined;
  try {
    const credentials = await exchangeCode(config, code, verifier);
    const api = youtube(credentials.accessToken);
    const [owned, requested] = await Promise.all([
      api.ownedChannels(),
      api.channelForHandle(handle),
    ]);
    const channel = owned.find(({ id }) => id === requested);
    if (!channel) {
      status = owned.length ? "different" : "noChannel";
    } else {
      const { data, error } = await createAdminClient().rpc("connect_youtube", {
        creator_id: user.id,
        channel_id: channel.id,
        channel_handle: handle,
        channel_name: channel.snippet.title,
        subscriber_count: Math.min(
          channel.statistics.subscriberCount ?? 0,
          2_147_483_647,
        ),
        credential: credentials.accessToken,
        expiration: credentials.expiresAt,
        refresh_credential: credentials.refreshToken,
      });
      if (error) throw error;
      if (!data) {
        status = "taken";
      } else {
        accountId = data;
        status = "importFailed";
        await importYouTubeComments({ id: data, external_id: channel.id }, api);
        status = "connected";
      }
    }
  } catch {
    console.error("YouTube connection did not complete", { stage: status });
  }
  redirect(inboxUrl(status, handle, accountId));
}
