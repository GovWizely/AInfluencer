"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import { instagramConfig } from "@/lib/instagram/config";
import { instagram } from "@/lib/instagram/meta";
import { isDemoAccount } from "@/lib/instagram/replies";
import { readAccountCredentials } from "@/lib/social/credentials";
import { createClient } from "@/lib/supabase/server";

export async function disconnectAccount(
  accountId: string,
): Promise<{ error: string | null }> {
  const user = await requireUser();
  if (!z.uuid().safeParse(accountId).success) {
    return { error: "Invalid account." };
  }

  const supabase = await createClient();
  const accountResult = await supabase
    .from("social_accounts")
    .select("platform, external_id")
    .eq("id", accountId)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (accountResult.error) {
    console.error("disconnectAccount lookup failed", {
      code: accountResult.error.code,
    });
    return { error: "Couldn't disconnect the account. Please try again." };
  }

  const account = accountResult.data;
  if (
    account?.platform === "instagram" &&
    !isDemoAccount(account.external_id)
  ) {
    const config = instagramConfig();
    if (config) {
      try {
        const credential = await readAccountCredentials(accountId);
        if (credential) {
          await instagram(config, credential.accessToken).unsubscribe(
            account.external_id,
          );
        }
      } catch {
        console.warn("Instagram message delivery could not be disabled", {
          accountId,
        });
      }
    }
  }

  const { error } = await supabase
    .from("social_accounts")
    .delete()
    .eq("id", accountId)
    .eq("owner_id", user.id);
  if (error) {
    console.error("disconnectAccount failed", { code: error.code });
    return { error: "Couldn't disconnect the account. Please try again." };
  }

  refresh();
  return { error: null };
}
