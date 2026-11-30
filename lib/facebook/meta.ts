import "server-only";

import { z } from "zod";

import {
  isMetaRateLimit,
  retryAfterMs,
  SocialRateLimitError,
  SocialReconnectError,
} from "@/lib/social/errors";

import type { FacebookConfig } from "./config";

const graph = "https://graph.facebook.com";

const fbId = z
  .union([z.string().min(1), z.number().int().safe()])
  .transform(String);
const timestamp = z
  .string()
  .refine((value) => Number.isFinite(Date.parse(value)));
const pageSchema = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    paging: z.object({ next: z.string().optional() }).optional(),
  });
const idOnly = z.object({ id: fbId });
const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive().optional(),
});
const fbPageSchema = idOnly.extend({
  name: z.string().min(1),
  username: z.string().min(1).optional(),
  followers_count: z.number().int().nonnegative().optional(),
  fan_count: z.number().int().nonnegative().optional(),
  access_token: z.string().min(1),
});
const summaryCount = z
  .object({
    summary: z
      .object({ total_count: z.number().int().nonnegative().optional() })
      .optional(),
  })
  .optional();
const postSchema = idOnly.extend({
  message: z.string().nullable().optional(),
  story: z.string().nullable().optional(),
  created_time: timestamp,
  likes: summaryCount,
  comments: summaryCount,
});
const authorSchema = idOnly.extend({ name: z.string().optional() });
const commentReplySchema = idOnly.extend({
  message: z.string().nullable().optional(),
  created_time: timestamp,
  from: authorSchema.optional(),
});
const commentSchema = commentReplySchema.extend({
  comments: pageSchema(commentReplySchema).optional(),
});

export type FacebookPage = z.infer<typeof fbPageSchema>;
export type FacebookPost = z.infer<typeof postSchema>;
export type FacebookComment = z.infer<typeof commentSchema>;

export function authorizationUrl(
  config: FacebookConfig,
  state: string,
  rerequest = false,
) {
  const url = new URL(
    `https://www.facebook.com/${config.version}/dialog/oauth`,
  );
  url.search = new URLSearchParams({
    client_id: config.appId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope:
      "pages_show_list,pages_read_engagement,pages_read_user_content,pages_manage_engagement",
    ...(rerequest ? { auth_type: "rerequest" } : {}),
    state,
  }).toString();
  return url;
}

async function request<T>(url: URL, schema: z.ZodType<T>, init?: RequestInit) {
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    redirect: "error",
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const code =
      typeof payload?.error?.code === "number" ? payload.error.code : undefined;
    if (isMetaRateLimit(response.status, code))
      throw new SocialRateLimitError(
        retryAfterMs(response.headers.get("retry-after")),
      );
    if (response.status === 401 || code === 190)
      throw new SocialReconnectError("Facebook access expired");
    throw new Error(`Facebook request failed (${response.status})`);
  }
  return schema.parse(await response.json());
}

export async function exchangeCode(config: FacebookConfig, code: string) {
  const tokenUrl = new URL(`/${config.version}/oauth/access_token`, graph);
  const short = await request(tokenUrl, tokenSchema, {
    method: "POST",
    body: new URLSearchParams({
      client_id: config.appId,
      client_secret: config.appSecret,
      redirect_uri: config.redirectUri,
      code,
    }),
  });
  const long = await request(tokenUrl, tokenSchema, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "fb_exchange_token",
      client_id: config.appId,
      client_secret: config.appSecret,
      fb_exchange_token: short.access_token,
    }),
  });
  return { token: long.access_token };
}

export function facebook(config: FacebookConfig, token: string) {
  function url(path: string, params?: Record<string, string>) {
    const result = new URL(`/${config.version}/${path}`, graph);
    result.search = new URLSearchParams(params).toString();
    return result;
  }

  function call<T>(
    target: URL,
    schema: z.ZodType<T>,
    {
      method,
      body,
      signal,
    }: {
      method?: "POST" | "DELETE";
      body?: unknown;
      signal?: AbortSignal;
    } = {},
  ) {
    if (target.origin !== graph) throw new Error("Unexpected Facebook URL");
    target.searchParams.delete("access_token");
    return request(target, schema, {
      method,
      signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }

  const pagesPage = pageSchema(fbPageSchema);
  const postsPage = pageSchema(postSchema);
  const commentsPage = pageSchema(commentSchema);
  const repliesPage = pageSchema(commentReplySchema);

  return {
    async pages(maxPages = 4, signal?: AbortSignal) {
      const items: FacebookPage[] = [];
      let next: URL | undefined = url("me/accounts", {
        fields: "id,name,username,followers_count,fan_count,access_token",
        limit: "100",
      });
      for (let pageIndex = 0; next && pageIndex < maxPages; pageIndex++) {
        const page: z.infer<typeof pagesPage> = await call(next, pagesPage, {
          signal,
        });
        items.push(...page.data);
        next = page.paging?.next ? new URL(page.paging.next) : undefined;
      }
      return items;
    },
    async *posts(
      pageId: string,
      limit = 25,
      maxPages = 4,
      signal?: AbortSignal,
    ) {
      let next: URL | undefined = url(`${encodeURIComponent(pageId)}/posts`, {
        fields:
          "id,message,story,created_time,likes.summary(true).limit(0),comments.summary(true).limit(0)",
        limit: String(limit),
      });
      for (let pageIndex = 0; next && pageIndex < maxPages; pageIndex++) {
        const page: z.infer<typeof postsPage> = await call(next, postsPage, {
          signal,
        });
        yield* page.data;
        next = page.paging?.next ? new URL(page.paging.next) : undefined;
      }
    },
    async comments(
      postId: string,
      limit = 50,
      maxPages = 4,
      signal?: AbortSignal,
    ) {
      const items: FacebookComment[] = [];
      let next: URL | undefined = url(
        `${encodeURIComponent(postId)}/comments`,
        {
          fields:
            "id,message,created_time,from{id,name},comments{id,message,created_time,from{id,name}}",
          limit: String(limit),
        },
      );
      for (let pageIndex = 0; next && pageIndex < maxPages; pageIndex++) {
        const page: z.infer<typeof commentsPage> = await call(
          next,
          commentsPage,
          { signal },
        );
        for (const comment of page.data) {
          let nextReply = comment.comments?.paging?.next
            ? new URL(comment.comments.paging.next)
            : undefined;
          for (
            let replyPageIndex = 1;
            nextReply && replyPageIndex < maxPages;
            replyPageIndex++
          ) {
            const extra: z.infer<typeof repliesPage> = await call(
              nextReply,
              repliesPage,
              { signal },
            );
            comment.comments?.data.push(...extra.data);
            nextReply = extra.paging?.next
              ? new URL(extra.paging.next)
              : undefined;
          }
          items.push(comment);
        }
        next = page.paging?.next ? new URL(page.paging.next) : undefined;
      }
      return items;
    },
    replyToComment: (commentId: string, text: string) =>
      call(url(`${encodeURIComponent(commentId)}/comments`), idOnly, {
        method: "POST",
        body: { message: text },
      }),
  };
}

export type Facebook = ReturnType<typeof facebook>;
