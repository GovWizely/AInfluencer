import "server-only";

export function tiktokConfig() {
  const appId = process.env.TIKTOK_APP_ID;
  const appSecret = process.env.TIKTOK_APP_SECRET;
  const authorizationUrl = process.env.TIKTOK_AUTHORIZATION_URL;
  const redirectUri = process.env.TIKTOK_REDIRECT_URI;
  if (
    !appId ||
    !appSecret ||
    !authorizationUrl ||
    !redirectUri ||
    !/^https:\/\//.test(authorizationUrl) ||
    !/^https?:\/\//.test(redirectUri) ||
    !process.env.SUPABASE_SECRET_KEY
  )
    return null;
  return { appId, appSecret, authorizationUrl, redirectUri };
}

export type TikTokConfig = NonNullable<ReturnType<typeof tiktokConfig>>;
