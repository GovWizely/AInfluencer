import "server-only";

import { z } from "zod";

import {
  isMetaRateLimit,
  retryAfterMs,
  SocialRateLimitError,
} from "@/lib/social/errors";

import type { InstagramConfig } from "./config";

const graph = "https://graph.instagram.com";
const conversationRequestIntervalMs = 510;
const conversationSlots = new Map<string | symbol, Promise<void>>();

async function waitForConversationSlot(account: string | symbol) {
  const previous = conversationSlots.get(account) ?? Promise.resolve();
  const next = previous.then(
    () =>
      new Promise<void>((resolve) =>
        setTimeout(resolve, conversationRequestIntervalMs),
      ),
  );
  conversationSlots.set(account, next);
  void next.then(() => {
    if (conversationSlots.get(account) === next)
      conversationSlots.delete(account);
  });
  await previous;
}
const instagramId = z
  .union([z.string().min(1), z.number().int().safe()])
  .transform(String);
const pageSchema = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    paging: z.object({ next: z.string().optional() }).optional(),
  });
const idOnly = z.object({ id: instagramId });
const conversationPage = pageSchema(idOnly);
const person = idOnly.extend({ username: z.string().optional() });
const shortToken = z.object({ access_token: z.string().min(1) });
const subscriptionResult = z.object({ success: z.literal(true) });
const longToken = shortToken.extend({ expires_in: z.number().positive() });
const profileSchema = z.object({
  user_id: instagramId,
  username: z.string().min(1),
  account_type: z.string(),
  name: z.string().optional(),
  followers_count: z.number().int().nonnegative().optional(),
});
const timestamp = z
  .string()
  .refine((value) => Number.isFinite(Date.parse(value)));
const messageSchema = idOnly.extend({
  created_time: timestamp,
  from: person,
  to: pageSchema(person),
  message: z.string().nullable().optional(),
});
const mediaSchema = idOnly.extend({
  caption: z.string().nullable().optional(),
  timestamp,
  like_count: z.number().int().nonnegative().optional(),
  comments_count: z.number().int().nonnegative().optional(),
});
const commentReplySchema = idOnly.extend({
  text: z.string().nullable().optional(),
  timestamp,
  username: z.string().optional(),
  from: person.optional(),
});
const commentSchema = commentReplySchema.extend({
  replies: pageSchema(commentReplySchema).optional(),
});

export type InstagramMedia = z.infer<typeof mediaSchema>;
export type InstagramComment = z.infer<typeof commentSchema>;

export function authorizationUrl(
  config: InstagramConfig,
  state: string,
  forceReauth = false,
) {
  const url = new URL("https://www.instagram.com/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: config.appId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope:
      "instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments",
    enable_fb_login: "false",
    ...(forceReauth ? { force_reauth: "true" } : {}),
    state,
  }).toString();
  return url;
}

export class InstagramRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code?: number,
  ) {
    super(`Instagram request failed (${status})`);
    this.name = "InstagramRequestError";
  }
}

export function isInstagramPermissionError(error: unknown) {
  return (
    error instanceof InstagramRequestError &&
    (error.status === 401 ||
      error.status === 403 ||
      error.code === 10 ||
      error.code === 190 ||
      error.code === 200)
  );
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
    throw new InstagramRequestError(response.status, code);
  }
  return schema.parse(await response.json());
}

export async function exchangeCode(config: InstagramConfig, code: string) {
  const short = await request(
    new URL("https://api.instagram.com/oauth/access_token"),
    shortToken,
    {
      method: "POST",
      body: new URLSearchParams({
        client_id: config.appId,
        client_secret: config.appSecret,
        redirect_uri: config.redirectUri,
        grant_type: "authorization_code",
        code,
      }),
    },
  );
  const url = new URL("/access_token", graph);
  url.search = new URLSearchParams({
    grant_type: "ig_exchange_token",
    client_secret: config.appSecret,
    access_token: short.access_token,
  }).toString();
  const result = await request(url, longToken);
  return {
    token: result.access_token,
    expiresAt: new Date(Date.now() + result.expires_in * 1000).toISOString(),
  };
}

export async function refreshAccessToken(token: string) {
  const url = new URL("/refresh_access_token", graph);
  url.search = new URLSearchParams({
    grant_type: "ig_refresh_token",
    access_token: token,
  }).toString();
  const result = await request(url, longToken);
  return {
    token: result.access_token,
    expiresAt: new Date(Date.now() + result.expires_in * 1000).toISOString(),
  };
}

export function instagram(
  config: InstagramConfig,
  token: string,
  accountId?: string,
) {
  const conversationKey = accountId ?? Symbol();
  function url(path: string, params?: Record<string, string>) {
    const result = new URL(`/${config.version}/${path}`, graph);
    result.search = new URLSearchParams(params).toString();
    return result;
  }

  function call<T>(
    url: URL,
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
    if (url.origin !== graph) throw new Error("Unexpected Instagram URL");
    url.searchParams.delete("access_token");
    return request(url, schema, {
      method,
      signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }

  async function conversationCall<T>(
    url: URL,
    schema: z.ZodType<T>,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    await waitForConversationSlot(conversationKey);
    return call(url, schema, { signal });
  }

  async function* conversations(participant?: string, signal?: AbortSignal) {
    let next: URL | undefined = url(
      "me/conversations",
      participant ? { user_id: participant } : { platform: "instagram" },
    );
    while (next) {
      const page: z.infer<typeof conversationPage> = await conversationCall(
        next,
        conversationPage,
        signal,
      );
      yield* page.data;
      next = page.paging?.next ? new URL(page.paging.next) : undefined;
    }
  }

  return {
    profile: () =>
      call(
        url("me", {
          fields: "user_id,username,account_type,name,followers_count",
        }),
        profileSchema,
      ),
    participant: (id: string) =>
      call(url(encodeURIComponent(id), { fields: "username" }), person),
    conversations,
    async messages(conversationId: string, limit = 20, signal?: AbortSignal) {
      const thread = await conversationCall(
        url(encodeURIComponent(conversationId), {
          fields: `messages.limit(${limit})`,
        }),
        z.object({ messages: pageSchema(idOnly).optional() }),
        signal,
      );
      const ids = (thread.messages?.data ?? []).slice(0, limit);
      const messages: z.infer<typeof messageSchema>[] = [];
      for (const { id } of ids) {
        const message = await conversationCall(
          url(encodeURIComponent(id), {
            fields: "id,created_time,from,to,message",
          }),
          messageSchema,
          signal,
        ).catch((error) => {
          if (error instanceof SocialRateLimitError) throw error;
          return null;
        });
        if (message) messages.push(message);
      }
      return messages;
    },
    subscribe: (id: string) =>
      call(
        url(`${encodeURIComponent(id)}/subscribed_apps`, {
          subscribed_fields: "messages,comments",
        }),
        subscriptionResult,
        { method: "POST", body: {} },
      ),
    unsubscribe: (id: string) =>
      call(
        url(`${encodeURIComponent(id)}/subscribed_apps`),
        subscriptionResult,
        {
          method: "DELETE",
        },
      ),
    send: (id: string, recipient: string, text: string) =>
      call(
        url(`${encodeURIComponent(id)}/messages`),
        z.object({ message_id: instagramId }),
        {
          method: "POST",
          body: { recipient: { id: recipient }, message: { text } },
        },
      ),
    async *media(limit = 25, maxPages = 4, signal?: AbortSignal) {
      const mediaPage = pageSchema(mediaSchema);
      let next: URL | undefined = url("me/media", {
        fields: "id,caption,timestamp,like_count,comments_count",
        limit: String(limit),
      });
      for (let pageIndex = 0; next && pageIndex < maxPages; pageIndex++) {
        const page: z.infer<typeof mediaPage> = await call(next, mediaPage, {
          signal,
        });
        yield* page.data;
        next = page.paging?.next ? new URL(page.paging.next) : undefined;
      }
    },
    async comments(
      mediaId: string,
      limit = 50,
      maxPages = 4,
      signal?: AbortSignal,
    ) {
      const commentPage = pageSchema(commentSchema);
      const replyPage = pageSchema(commentReplySchema);
      const items: InstagramComment[] = [];
      let next: URL | undefined = url(
        `${encodeURIComponent(mediaId)}/comments`,
        {
          fields:
            "id,text,timestamp,username,from,replies{id,text,timestamp,username,from}",
          limit: String(limit),
        },
      );
      for (let pageIndex = 0; next && pageIndex < maxPages; pageIndex++) {
        const page: z.infer<typeof commentPage> = await call(
          next,
          commentPage,
          { signal },
        );
        for (const comment of page.data) {
          let nextReply = comment.replies?.paging?.next
            ? new URL(comment.replies.paging.next)
            : undefined;
          for (
            let replyPageIndex = 1;
            nextReply && replyPageIndex < maxPages;
            replyPageIndex++
          ) {
            const extra: z.infer<typeof replyPage> = await call(
              nextReply,
              replyPage,
              { signal },
            );
            comment.replies?.data.push(...extra.data);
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
      call(url(`${encodeURIComponent(commentId)}/replies`), idOnly, {
        method: "POST",
        body: { message: text },
      }),
  };
}

export type Instagram = ReturnType<typeof instagram>;
