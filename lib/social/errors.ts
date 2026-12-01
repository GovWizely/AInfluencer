export class SocialRateLimitError extends Error {
  constructor(public readonly retryAfterMs: number | null = null) {
    super("The platform is limiting requests");
    this.name = "SocialRateLimitError";
  }
}

export class SocialReconnectError extends Error {
  constructor(message = "The account needs to be connected again") {
    super(message);
    this.name = "SocialReconnectError";
  }
}

const maxRetryAfterMs = 24 * 60 * 60_000;

/** Parses a Retry-After header (seconds or HTTP date) into milliseconds. */
export function retryAfterMs(
  header: string | null | undefined,
  now = Date.now(),
): number | null {
  if (!header) return null;
  const value = header.trim();
  const ms = /^\d+$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - now;
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.min(ms, maxRetryAfterMs);
}

// Graph API throttling: app (4), user (17), page (32), custom (613) and
// business use case (80001-80014) rate limits.
export function isMetaRateLimit(status: number, code: number | undefined) {
  return (
    status === 429 ||
    code === 4 ||
    code === 17 ||
    code === 32 ||
    code === 613 ||
    (code !== undefined && code >= 80001 && code <= 80014)
  );
}
