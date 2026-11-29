import { z } from "zod";

export const handleSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => value.replace(/^@/, ""))
  .pipe(
    z
      .string()
      .regex(/^[a-z0-9](?:[a-z0-9._-]{0,48}[a-z0-9])?$/)
      .refine((value) => !value.includes("..")),
  );

export const connectCookie = "facebook-connect";
export const connectCookieSchema = z.object({
  state: z.uuid(),
  ownerId: z.uuid(),
  handle: handleSchema,
});

export function inboxUrl(status: string, handle?: string, account?: string) {
  return `/inbox?${new URLSearchParams({
    facebook: status,
    ...(handle ? { facebookHandle: handle } : {}),
    ...(account ? { account } : {}),
  })}`;
}

function slug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function matchesPageHandle(
  page: { username?: string | null; name: string },
  handle: string,
) {
  if (page.username) return page.username.toLowerCase() === handle;
  const normalized = slug(handle);
  return normalized.length > 0 && slug(page.name) === normalized;
}

export function findMatchingPage<
  T extends { username?: string | null; name: string },
>(pages: readonly T[], handle: string): T | undefined {
  const byUsername = pages.find(
    (page) => page.username && page.username.toLowerCase() === handle,
  );
  if (byUsername) return byUsername;
  const normalized = slug(handle);
  if (!normalized) return undefined;
  return pages.find((page) => !page.username && slug(page.name) === normalized);
}
