import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";

import { requireUser } from "@/lib/auth/session";
import { instagramConfig } from "@/lib/instagram/config";
import {
  importFirstMessages,
  importInstagramComments,
  importMessages,
} from "@/lib/instagram/inbox";
import { exchangeCode, instagram } from "@/lib/instagram/meta";
import {
  connectCookie,
  connectCookieSchema,
  inboxUrl,
} from "@/lib/instagram/onboarding";
import { connectInstagramAccount } from "@/lib/social/credentials";

export const maxDuration = 300;

export async function GET(request: Request) {
  const user = await requireUser();
  const config = instagramConfig();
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
  const { handle } = pending.data;
  if (!config) redirect(inboxUrl("unavailable", handle));

  const code = params.get("code");
  if (!code) redirect(inboxUrl("denied", handle));

  let status = "failed";
  try {
    const credential = await exchangeCode(config, code);
    const api = instagram(config, credential.token);
    const profile = await api.profile();
    if (
      !["BUSINESS", "MEDIA_CREATOR", "CREATOR"].includes(
        profile.account_type.toUpperCase(),
      )
    ) {
      status = "personal";
    } else if (profile.username.toLowerCase() !== handle) {
      status = "different";
    } else {
      const accountId = await connectInstagramAccount({
        creator_id: user.id,
        instagram_id: profile.user_id,
        instagram_handle: profile.username,
        instagram_name: profile.name || profile.username,
        follower_count: profile.followers_count ?? 0,
        credential: credential.token,
        expiration: credential.expiresAt,
      });
      if (!accountId) {
        status = "taken";
      } else {
        const account = {
          id: accountId,
          external_id: profile.user_id,
          handle: profile.username,
        };
        const history = instagram(config, credential.token, profile.user_id);
        after(async () => {
          try {
            await history.subscribe(profile.user_id);
          } catch {
            console.error("Instagram message delivery could not be activated");
          }
          try {
            await importMessages(account, history);
          } catch {
            console.error(
              "Instagram background message import did not complete",
            );
          }
          try {
            await importInstagramComments(account, history);
          } catch {
            console.error(
              "Instagram background comment import did not complete",
            );
          }
        });
        const signal = AbortSignal.timeout(2500);
        await Promise.race([
          importFirstMessages(account, history, signal).catch(() => {}),
          new Promise<void>((resolve) =>
            signal.addEventListener("abort", () => resolve(), { once: true }),
          ),
        ]);
        status = "importing";
      }
    }
  } catch {
    console.error("Instagram connection did not complete", { stage: status });
  }
  redirect(inboxUrl(status, handle));
}
