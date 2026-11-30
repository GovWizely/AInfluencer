import { z } from "zod";

export const handleSchema = z
  .string()
  .trim()
  .transform((handle) =>
    handle.replace(/^@/, "").normalize("NFC").toLowerCase(),
  )
  .refine(
    (handle) =>
      /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_.·-]*$/u.test(handle) &&
      !/[_.·-]$/.test(handle) &&
      Array.from(handle).length <= 30,
  );

export const connectCookie = "youtube-connect";
export const connectCookieSchema = z.object({
  state: z.uuid(),
  ownerId: z.uuid(),
  handle: handleSchema,
  verifier: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

export function inboxUrl(status: string, handle?: string, account?: string) {
  return `/inbox?${new URLSearchParams({
    youtube: status,
    ...(handle ? { youtubeHandle: handle } : {}),
    ...(account ? { platform: "youtube", account } : {}),
  })}`;
}
