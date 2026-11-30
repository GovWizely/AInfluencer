import "server-only";

import { z } from "zod";

import {
  retryAfterMs,
  SocialRateLimitError,
  SocialReconnectError,
} from "@/lib/social/errors";

import type { TikTokConfig } from "./config";

const base = "https://business-api.tiktok.com/open_api/v1.3";
const pageSize = 30;
const recentVideos = 20;
// TikTok API for Business: 40100 is "requests too frequent"; 40102, 40104 and
// 40105 are expired, missing or invalid access tokens.
const rateLimitCode = 40100;
const reconnectCodes = new Set([40102, 40104, 40105]);

const envelope = z.object({
  code: z.number(),
  data: z.unknown().optional(),
});
const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  open_id: z.string().min(1),
  refresh_token: z.string().min(1),
  refresh_token_expires_in: z.number().positive(),
});
const profileSchema = z.object({
  username: z.string().min(1),
  display_name: z.string().optional(),
  followers_count: z.number().int().nonnegative().optional(),
});
const videoSchema = z.object({
  item_id: z.string().min(1),
  caption: z.string().optional(),
  create_time: z.coerce.number().optional(),
  likes: z.number().int().nonnegative().optional(),
  comments: z.number().int().nonnegative().optional(),
});
const commentSchema = z.object({
  comment_id: z.coerce.string().min(1),
  video_id: z.coerce.string(),
  create_time: z.coerce.number(),
  text: z.string(),
  owner: z.boolean().optional(),
  username: z.string().optional(),
  display_name: z.string().optional(),
  unique_identifier: z.string().optional(),
});
const threadSchema = commentSchema.extend({
  reply_list: z.array(commentSchema).optional(),
});
const paging = {
  cursor: z.coerce.number().optional(),
  has_more: z.boolean().optional(),
};
const videoPage = z.object({
  videos: z.array(videoSchema).default([]),
  ...paging,
});
const commentPage = z.object({
  comments: z.array(threadSchema).default([]),
  ...paging,
});
const replySchema = z.object({ comment_id: z.coerce.string().min(1) });

export type TikTokComment = z.infer<typeof threadSchema>;

async function call(path: string, init: RequestInit = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init.headers },
  });
  const body = envelope.safeParse(await response.json().catch(() => null));
  const code = body.success ? body.data.code : undefined;
  if (response.status === 429 || code === rateLimitCode)
    throw new SocialRateLimitError(
      retryAfterMs(response.headers.get("retry-after")),
    );
  if (code !== undefined && reconnectCodes.has(code))
    throw new SocialReconnectError("TikTok sign-in has expired");
  if (!response.ok || !body.success || body.data.code !== 0)
    throw new Error("TikTok request failed");
  return body.data.data;
}

function credential(data: unknown) {
  const token = tokenSchema.parse(data);
  const now = Date.now();
  return {
    token: token.access_token,
    expiresAt: new Date(now + token.expires_in * 1000).toISOString(),
    refreshToken: token.refresh_token,
    refreshExpiresAt: new Date(
      now + token.refresh_token_expires_in * 1000,
    ).toISOString(),
    openId: token.open_id,
  };
}

export function authorizationUrl(config: TikTokConfig, state: string) {
  const url = new URL(config.authorizationUrl);
  url.searchParams.set("state", state);
  return url.toString();
}

export async function exchangeCode(config: TikTokConfig, code: string) {
  return credential(
    await call("/tt_user/oauth2/token/", {
      method: "POST",
      body: JSON.stringify({
        client_id: config.appId,
        client_secret: config.appSecret,
        grant_type: "authorization_code",
        auth_code: code,
        redirect_uri: config.redirectUri,
      }),
    }),
  );
}

export async function refreshCredential(
  config: TikTokConfig,
  refreshToken: string,
) {
  return credential(
    await call("/tt_user/oauth2/refresh_token/", {
      method: "POST",
      body: JSON.stringify({
        client_id: config.appId,
        client_secret: config.appSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
    }),
  );
}

export function tiktok(token: string, businessId: string) {
  const headers = { "Access-Token": token };
  const get = (path: string, params: Record<string, string | number>) =>
    call(
      `${path}?${new URLSearchParams(
        Object.entries({ business_id: businessId, ...params }).map(
          ([key, value]) => [key, String(value)],
        ),
      )}`,
      { headers },
    );

  return {
    async profile() {
      return profileSchema.parse(
        await get("/business/get/", {
          fields: JSON.stringify([
            "username",
            "display_name",
            "followers_count",
          ]),
        }),
      );
    },
    async *videos() {
      let cursor: number | undefined;
      let seen = 0;
      for (;;) {
        const result = videoPage.parse(
          await get("/business/video/list/", {
            fields: JSON.stringify([
              "item_id",
              "caption",
              "create_time",
              "likes",
              "comments",
            ]),
            max_count: Math.min(pageSize, recentVideos),
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        for (const video of result.videos) {
          yield video;
          if (++seen >= recentVideos) return;
        }
        if (!result.has_more || result.cursor === undefined) return;
        cursor = result.cursor;
      }
    },
    async *comments(videoId: string) {
      let cursor = 0;
      for (;;) {
        const result = commentPage.parse(
          await get("/business/comment/list/", {
            video_id: videoId,
            include_replies: "true",
            status: "PUBLIC",
            sort_field: "create_time",
            sort_order: "desc",
            max_count: pageSize,
            cursor,
          }),
        );
        yield* result.comments;
        if (!result.has_more || result.cursor === undefined) return;
        cursor = result.cursor;
      }
    },
    async reply(videoId: string, commentId: string, text: string) {
      return replySchema.parse(
        await call("/business/comment/reply/create/", {
          method: "POST",
          headers,
          body: JSON.stringify({
            business_id: businessId,
            video_id: videoId,
            comment_id: commentId,
            text,
          }),
        }),
      ).comment_id;
    },
  };
}

export type TikTok = ReturnType<typeof tiktok>;
