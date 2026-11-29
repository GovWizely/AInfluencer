import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth/session";
import { facebookConfig } from "@/lib/facebook/config";
import { importFacebookComments } from "@/lib/facebook/inbox";
import { exchangeCode, facebook } from "@/lib/facebook/meta";
import {
  connectCookie,
  connectCookieSchema,
  inboxUrl,
  matchesPageHandle,
} from "@/lib/facebook/onboarding";
import { connectFacebookAccount } from "@/lib/social/credentials";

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

  const { handle } = pending.data;
  const config = facebookConfig();
  if (!config) redirect(inboxUrl("unavailable", handle));

  const code = params.get("code");
  if (!code) redirect(inboxUrl("denied", handle));

  let status = "failed";
  let accountId: string | undefined;
  try {
    const userCredential = await exchangeCode(config, code);
    const pages = await facebook(config, userCredential.token).pages();
    if (!pages.length) {
      status = "noPage";
    } else {
      const page = pages.find((candidate) =>
        matchesPageHandle(candidate, handle),
      );
      if (!page) {
        status = "different";
      } else {
        const connectedId = await connectFacebookAccount({
          creator_id: user.id,
          page_id: page.id,
          page_handle: page.username || handle,
          page_name: page.name,
          follower_count: Math.min(
            page.followers_count ?? page.fan_count ?? 0,
            2_147_483_647,
          ),
          credential: page.access_token,
        });
        if (!connectedId) {
          status = "taken";
        } else {
          accountId = connectedId;
          status = "importFailed";
          await importFacebookComments(
            { id: connectedId, external_id: page.id },
            facebook(config, page.access_token),
          );
          status = "connected";
        }
      }
    }
  } catch {
    console.error("Facebook connection did not complete", { stage: status });
  }
  redirect(inboxUrl(status, handle, accountId));
}
