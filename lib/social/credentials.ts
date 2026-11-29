import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";

import type { SocialCredentials } from "./provider";

export async function readAccountCredentials(
  accountId: string,
): Promise<SocialCredentials | null> {
  const { data, error } = await createAdminClient()
    .from("account_credentials")
    .select("access_token, refresh_token, expires_at")
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: data.expires_at,
  };
}

export async function saveAccountCredentials(
  accountId: string,
  credentials: Pick<SocialCredentials, "accessToken"> &
    Partial<Omit<SocialCredentials, "accessToken">>,
): Promise<void> {
  const { error } = await createAdminClient()
    .from("account_credentials")
    .upsert({
      account_id: accountId,
      access_token: credentials.accessToken,
      refresh_token: credentials.refreshToken ?? null,
      expires_at: credentials.expiresAt ?? null,
    });
  if (error) throw error;
}

export async function connectInstagramAccount(
  args: Database["public"]["Functions"]["connect_instagram"]["Args"],
): Promise<string | null> {
  const { data, error } = await createAdminClient().rpc(
    "connect_instagram",
    args,
  );
  if (error) throw error;
  return data;
}

export async function connectFacebookAccount(
  args: Database["public"]["Functions"]["connect_facebook"]["Args"],
): Promise<string | null> {
  const { data, error } = await createAdminClient().rpc(
    "connect_facebook",
    args,
  );
  if (error) throw error;
  return data;
}
