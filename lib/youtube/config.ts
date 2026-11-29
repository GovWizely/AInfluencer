import "server-only";

import { publicEnv } from "@/lib/env";
import { isLocalSupabaseUrl } from "@/scripts/demo/seed.mjs";

export function youtubeConfig() {
  const clientId = process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  const redirectUri = process.env.YOUTUBE_REDIRECT_URI;
  if (
    !clientId ||
    !clientSecret ||
    !redirectUri ||
    !process.env.SUPABASE_SECRET_KEY
  )
    return null;
  const uri = URL.canParse(redirectUri) ? new URL(redirectUri) : null;
  if (
    !uri ||
    (uri.protocol !== "https:" &&
      !(
        uri.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(uri.hostname)
      )) ||
    uri.pathname !== "/inbox/youtube-callback" ||
    uri.search ||
    uri.hash ||
    uri.username ||
    uri.password
  )
    return null;
  return { clientId, clientSecret, redirectUri };
}

export type YouTubeConfig = NonNullable<ReturnType<typeof youtubeConfig>>;

export function youtubeSampleAvailable() {
  return (
    process.env.NODE_ENV === "development" &&
    !!process.env.SUPABASE_SECRET_KEY &&
    isLocalSupabaseUrl(publicEnv.NEXT_PUBLIC_SUPABASE_URL)
  );
}
