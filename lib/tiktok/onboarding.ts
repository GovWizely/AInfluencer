import { z } from "zod";

export const tiktokHandleSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => value.replace(/^@/, ""))
  .pipe(z.string().regex(/^[a-z0-9_.]{1,23}[a-z0-9_]$/));

export const tiktokConnectCookie = "tiktok-connect";
export const tiktokConnectCookieSchema = z.object({
  state: z.uuid(),
  ownerId: z.uuid(),
  handle: tiktokHandleSchema,
});

export function tiktokInboxUrl(status: string, handle?: string) {
  return `/inbox?${new URLSearchParams({ tiktok: status, ...(handle ? { handle } : {}) })}`;
}
