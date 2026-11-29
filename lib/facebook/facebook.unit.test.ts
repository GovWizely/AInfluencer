import { afterEach, describe, expect, it, vi } from "vitest";

import { type FacebookConfig, facebookConfig } from "./config";
import { commentBody } from "./inbox";
import { authorizationUrl, exchangeCode, facebook } from "./meta";
import {
  findMatchingPage,
  handleSchema,
  matchesPageHandle,
} from "./onboarding";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(),
}));

const config: FacebookConfig = {
  appId: "fb-app",
  appSecret: "fb-secret",
  redirectUri: "https://example.test/inbox/facebook-callback",
  version: "v27.0",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Facebook onboarding", () => {
  it("rejects non-loopback HTTP Facebook redirect URIs", () => {
    vi.stubEnv("FACEBOOK_APP_ID", "fb-app");
    vi.stubEnv("FACEBOOK_APP_SECRET", "fb-secret");
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb-secret");
    vi.stubEnv("FACEBOOK_REDIRECT_URI", "http://example.test/callback");
    expect(facebookConfig()).toBeNull();

    vi.stubEnv("FACEBOOK_REDIRECT_URI", "https://example.test/callback");
    expect(facebookConfig()?.redirectUri).toBe("https://example.test/callback");
  });

  it("normalizes a Page handle and rejects URLs", () => {
    expect(handleSchema.parse(" @Studio.Page ")).toBe("studio.page");
    expect(
      handleSchema.safeParse("https://facebook.com/studiopage").success,
    ).toBe(false);
  });

  it("matches Pages by username or normalized name", () => {
    expect(
      matchesPageHandle(
        { name: "Studio Coffee", username: "StudioCoffee" },
        "studiocoffee",
      ),
    ).toBe(true);
    expect(matchesPageHandle({ name: "Studio Coffee!" }, "studiocoffee")).toBe(
      true,
    );
    expect(
      matchesPageHandle(
        { name: "Other Brand", username: "otherbrand" },
        "studiocoffee",
      ),
    ).toBe(false);

    expect(
      findMatchingPage(
        [
          { id: "name-only", name: "Studio Coffee" },
          { id: "exact-username", name: "Coffee Co", username: "StudioCoffee" },
        ],
        "studiocoffee",
      )?.id,
    ).toBe("exact-username");
  });

  it("requests the Facebook Page scopes in authorizationUrl", () => {
    const url = new URL(authorizationUrl(config, "state-1", true));
    expect(url.origin).toBe("https://www.facebook.com");
    expect(url.searchParams.get("scope")).toBe(
      "pages_show_list,pages_read_engagement,pages_read_user_content,pages_manage_engagement",
    );
    expect(url.searchParams.get("auth_type")).toBe("rerequest");
  });

  it("formats comment body cleanly", () => {
    expect(commentBody("  Hello  ")).toBe("Hello");
    expect(commentBody("")).toBe("View this comment on Facebook.");
  });
});

describe("Facebook Graph client", () => {
  it("exchanges an OAuth code for a long-lived user token", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ access_token: "short-token" }))
      .mockResolvedValueOnce(Response.json({ access_token: "long-token" }));
    vi.stubGlobal("fetch", fetchMock);

    const token = await exchangeCode(config, "auth-code");
    expect(token).toEqual({ token: "long-token" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("lists Pages, fetches Page posts and comments, and replies as Page", async () => {
    const calls: { url: string; method?: string; body?: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const href = String(input);
        calls.push({
          url: href,
          method: init?.method,
          body: init?.body ? JSON.parse(String(init.body)) : undefined,
        });
        if (href.includes("/me/accounts")) {
          return Response.json({
            data: [
              {
                id: "page-1",
                name: "Studio Coffee",
                username: "studiocoffee",
                followers_count: 1200,
                access_token: "page-token-1",
              },
            ],
          });
        }
        if (href.includes("/page-1/posts")) {
          return Response.json({
            data: [
              {
                id: "page-1_post-1",
                message: "New roast just dropped",
                created_time: "2026-01-01T10:00:00+0000",
                likes: { summary: { total_count: 42 } },
                comments: { summary: { total_count: 2 } },
              },
            ],
          });
        }
        if (href.includes("after=reply-cursor")) {
          return Response.json({
            data: [
              {
                id: "fb-c3",
                message: "Following up with tracking info!",
                created_time: "2026-01-01T10:12:00+0000",
                from: { id: "page-1", name: "Studio Coffee" },
              },
            ],
          });
        }
        if (href.includes("/comments") && init?.method !== "POST") {
          return Response.json({
            data: [
              {
                id: "fb-c1",
                message: "Do you ship to Canada?",
                created_time: "2026-01-01T10:05:00+0000",
                from: { id: "user-1", name: "Maya Chen" },
                comments: {
                  data: [
                    {
                      id: "fb-c2",
                      message: "Yes, we ship worldwide!",
                      created_time: "2026-01-01T10:08:00+0000",
                      from: { id: "page-1", name: "Studio Coffee" },
                    },
                  ],
                  paging: {
                    next: "https://graph.facebook.com/v27.0/fb-c1/comments?after=reply-cursor",
                  },
                },
              },
            ],
          });
        }
        if (href.includes("/fb-c1/comments") && init?.method === "POST") {
          return Response.json({ id: "fb-reply-1" });
        }
        return Response.json({});
      }),
    );

    const userApi = facebook(config, "user-token");
    const pages = await userApi.pages();
    expect(pages).toHaveLength(1);
    expect(pages[0].access_token).toBe("page-token-1");

    const pageApi = facebook(config, pages[0].access_token);
    const posts = [];
    for await (const post of pageApi.posts("page-1")) posts.push(post);
    expect(posts).toHaveLength(1);
    expect(posts[0].id).toBe("page-1_post-1");

    const comments = await pageApi.comments("page-1_post-1");
    expect(comments).toHaveLength(1);
    expect(comments[0].comments?.data.map((r) => r.id)).toEqual([
      "fb-c2",
      "fb-c3",
    ]);

    const reply = await pageApi.replyToComment("fb-c1", "Thanks Maya!");
    expect(reply).toEqual({ id: "fb-reply-1" });
    expect(calls.at(-1)).toMatchObject({
      method: "POST",
      body: { message: "Thanks Maya!" },
    });
  });

  it("rejects pagination links outside graph.facebook.com", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          data: [],
          paging: { next: "https://evil.example/me/accounts" },
        }),
      ),
    );

    await expect(facebook(config, "token").pages()).rejects.toThrow();
  });
});
