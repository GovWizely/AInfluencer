import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

import { InstagramOnboarding } from "./instagram-onboarding";

const instagramConfig = vi.hoisted(() => vi.fn());
vi.mock("@/lib/instagram/config", () => ({ instagramConfig }));
const tiktokConfig = vi.hoisted(() => vi.fn());
vi.mock("@/lib/tiktok/config", () => ({ tiktokConfig }));
vi.mock("./tiktok-connect", () => ({
  TikTokConnect: ({ demo }: { demo: boolean }) =>
    demo ? "Open sample inbox" : "Connect TikTok",
}));
vi.mock("@/lib/env", () => ({
  publicEnv: { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" },
}));
vi.mock("./instagram-connect", () => ({
  InstagramConnect: ({ demo }: { demo: boolean }) =>
    demo ? "Open sample inbox" : "Connect Instagram",
}));

afterEach(() => vi.unstubAllEnvs());

it.each([
  { configured: true, mode: "production", label: "Connect Instagram" },
  { configured: false, mode: "development", label: "Open sample inbox" },
  {
    configured: false,
    mode: "production",
    label: "Connecting Instagram is coming soon.",
  },
] as const)(
  "shows the Creator guide on the handle step with $label",
  ({ configured, mode, label }) => {
    instagramConfig.mockReturnValue(configured ? {} : null);
    vi.stubEnv("NODE_ENV", mode);
    vi.stubEnv("SUPABASE_SECRET_KEY", "test-secret");

    const html = renderToStaticMarkup(
      createElement(InstagramOnboarding, {
        empty: true,
        handle: undefined,
        status: undefined,
        hasDemo: false,
      }),
    );

    expect(html).toContain(label);
    expect(html).toContain(
      "Using a personal account? Switch to a Creator account",
    );
    expect(html).toContain("Switch to professional account");
  },
);

it("opens the existing connection section when coming from settings", () => {
  instagramConfig.mockReturnValue({});
  const html = renderToStaticMarkup(
    createElement(InstagramOnboarding, {
      empty: false,
      handle: undefined,
      status: "connect",
      hasDemo: false,
    }),
  );

  expect(html).toContain('id="connect-instagram"');
  expect(html).toContain('<details open=""');
  expect(html).toContain("Connect Instagram");
});

it("does not offer a sample inbox without a server key in development", () => {
  instagramConfig.mockReturnValue(null);
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("SUPABASE_SECRET_KEY", undefined);

  const html = renderToStaticMarkup(
    createElement(InstagramOnboarding, {
      empty: true,
      handle: undefined,
      status: undefined,
      hasDemo: false,
    }),
  );

  expect(html).toContain("Connecting Instagram is coming soon.");
  expect(html).not.toContain("Open sample inbox");
});

it.each([
  { configured: true, mode: "production", label: "Connect TikTok" },
  { configured: false, mode: "development", label: "Open sample inbox" },
  {
    configured: false,
    mode: "production",
    label: "Connecting TikTok is coming soon.",
  },
] as const)(
  "opens on TikTok with $label after a TikTok connection attempt",
  ({ configured, mode, label }) => {
    instagramConfig.mockReturnValue(null);
    tiktokConfig.mockReturnValue(configured ? {} : null);
    vi.stubEnv("NODE_ENV", mode);
    vi.stubEnv("SUPABASE_SECRET_KEY", "test-secret");

    const html = renderToStaticMarkup(
      createElement(InstagramOnboarding, {
        empty: true,
        handle: "creator",
        status: undefined,
        tiktokStatus: "denied",
        hasDemo: false,
      }),
    );

    expect(html).toContain(label);
    expect(html).toContain("TikTok wasn&#x27;t connected.");
    expect(html).toContain("Switch to Business Account");
    expect(html).not.toContain("Switch to professional account");
  },
);
