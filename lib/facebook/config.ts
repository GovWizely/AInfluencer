import "server-only";

import { isLocalSupabaseUrl } from "@/scripts/demo/seed.mjs";

export function facebookConfig() {
  const appId = process.env.FACEBOOK_APP_ID;
  const appSecret = process.env.FACEBOOK_APP_SECRET;
  const redirectUri = process.env.FACEBOOK_REDIRECT_URI;
  const version = process.env.FACEBOOK_GRAPH_VERSION || "v27.0";
  if (
    !appId ||
    !appSecret ||
    !redirectUri ||
    !/^https?:\/\//.test(redirectUri) ||
    !/^v\d+\.\d+$/.test(version) ||
    !process.env.SUPABASE_SECRET_KEY
  )
    return null;
  return { appId, appSecret, redirectUri, version };
}

export type FacebookConfig = NonNullable<ReturnType<typeof facebookConfig>>;

export function facebookSampleAvailable() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  return (
    process.env.NODE_ENV === "development" &&
    Boolean(process.env.SUPABASE_SECRET_KEY) &&
    Boolean(supabaseUrl) &&
    isLocalSupabaseUrl(supabaseUrl as string)
  );
}
