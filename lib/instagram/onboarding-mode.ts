import { publicEnv } from "@/lib/env";
import { isLocalSupabaseUrl } from "@/scripts/demo/seed.mjs";

import { instagramConfig } from "./config";

export function instagramOnboardingMode() {
  if (instagramConfig()) return "connect";
  if (
    process.env.NODE_ENV === "development" &&
    process.env.SUPABASE_SECRET_KEY &&
    isLocalSupabaseUrl(publicEnv.NEXT_PUBLIC_SUPABASE_URL)
  ) {
    return "demo";
  }
  return "unavailable";
}
