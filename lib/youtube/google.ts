import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";

import {
  retryAfterMs,
  SocialRateLimitError,
  SocialReconnectError,
} from "@/lib/social/errors";

import type { YouTubeConfig } from "./config";

const scope = "https://www.googleapis.com/auth/youtube.force-ssl";
const tokenUrl = "https://oauth2.googleapis.com/token";
const apiUrl = "https://www.googleapis.com/youtube/v3/";
const rateLimitReasons = new Set([
  "quotaExceeded",
  "rateLimitExceeded",
  "userRateLimitExceeded",
]);

export function authorizationUrl(
  config: YouTubeConfig,
  state: string,
  verifier: string,
) {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope,
    access_type: "offline",
    prompt: "select_account consent",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  return url;
}

async function token(config: YouTubeConfig, params: Record<string, string>) {
  const response = await fetch(tokenUrl, {
    method: "POST",
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      ...params,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 400 || response.status === 401)
    throw new YouTubeReconnectError();
  if (!response.ok) throw new Error("Google token request failed");
  return z
    .object({
      access_token: z.string().min(1),
      expires_in: z.number().int().positive(),
      refresh_token: z.string().min(1).optional(),
    })
    .parse(await response.json());
}

export class YouTubeReconnectError extends SocialReconnectError {}

export async function exchangeCode(
  config: YouTubeConfig,
  code: string,
  verifier: string,
) {
  const result = await token(config, {
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    redirect_uri: config.redirectUri,
  });
  if (!result.refresh_token) throw new YouTubeReconnectError();
  return {
    accessToken: result.access_token,
    expiresAt: new Date(Date.now() + result.expires_in * 1000).toISOString(),
    refreshToken: result.refresh_token,
  };
}

export async function refreshAccess(
  config: YouTubeConfig,
  refreshToken: string,
) {
  const result = await token(config, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  return {
    accessToken: result.access_token,
    expiresAt: new Date(Date.now() + result.expires_in * 1000).toISOString(),
  };
}

const channel = z.object({
  id: z.string().min(1),
  snippet: z.object({ title: z.string() }),
  statistics: z.object({
    subscriberCount: z.coerce.number().int().nonnegative().optional(),
  }),
});

const comment = z.object({
  id: z.string().min(1),
  snippet: z.object({
    textOriginal: z.string().optional(),
    textDisplay: z.string().optional(),
    authorDisplayName: z.string().optional(),
    authorChannelId: z.object({ value: z.string() }).optional(),
    publishedAt: z.iso.datetime({ offset: true }),
    updatedAt: z.iso.datetime({ offset: true }).optional(),
  }),
});

export type YouTubeComment = z.infer<typeof comment>;

const threads = z.object({
  items: z
    .array(
      z.object({
        snippet: z.object({ topLevelComment: comment }),
        replies: z.object({ comments: z.array(comment) }).optional(),
      }),
    )
    .default([]),
});

export function youtube(accessToken: string) {
  async function request(
    path: string,
    query: Record<string, string>,
    body?: object,
  ) {
    const url = new URL(path, apiUrl);
    url.search = new URLSearchParams(query).toString();
    const response = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401) throw new YouTubeReconnectError();
    if (response.status === 403 || response.status === 429) {
      const payload = await response.json().catch(() => null);
      const reasons: unknown[] = Array.isArray(payload?.error?.errors)
        ? payload.error.errors.map(
            (error: { reason?: unknown }) => error.reason,
          )
        : [];
      if (
        response.status === 429 ||
        reasons.some((reason) => rateLimitReasons.has(String(reason)))
      )
        throw new SocialRateLimitError(
          retryAfterMs(response.headers.get("retry-after")),
        );
    }
    if (!response.ok) throw new Error("YouTube request failed");
    return response.json() as Promise<unknown>;
  }

  return {
    async ownedChannels() {
      return z.object({ items: z.array(channel).default([]) }).parse(
        await request("channels", {
          part: "snippet,statistics",
          mine: "true",
          maxResults: "50",
        }),
      ).items;
    },
    async channelForHandle(handle: string) {
      return z
        .object({ items: z.array(z.object({ id: z.string() })).default([]) })
        .parse(
          await request("channels", { part: "id", forHandle: `@${handle}` }),
        ).items[0]?.id;
    },
    async threads(channelId: string) {
      return threads.parse(
        await request("commentThreads", {
          part: "snippet,replies",
          allThreadsRelatedToChannelId: channelId,
          maxResults: "50",
          order: "time",
          textFormat: "plainText",
        }),
      ).items;
    },
    async reply(parentId: string, textOriginal: string) {
      return comment.parse(
        await request(
          "comments",
          { part: "snippet" },
          {
            snippet: { parentId, textOriginal },
          },
        ),
      );
    },
  };
}
