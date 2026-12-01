# AInfluencer

Next.js 16 + Supabase app with email sign-in and a unified inbox for Instagram messages and TikTok and YouTube comments.

## Requirements

- Node 24, pnpm 10 (`corepack enable`)
- Docker + [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) for the local stack

## Local development

```bash
pnpm install
pnpm supabase:start   # local Postgres, Auth, Studio, Mailpit
pnpm supabase:env     # writes .env.local with the local URL + keys
pnpm dev
```

- App: http://127.0.0.1:3000 (use `127.0.0.1`, not `localhost`, so it matches `site_url` and the cookie domain of the login link)
- Mailpit (catches login emails): http://127.0.0.1:54324
- Studio: http://127.0.0.1:54323

After changing migrations, run `pnpm supabase:reset` and `pnpm supabase:types`.

### Demo inbox data

In local development, if Instagram, TikTok or YouTube is not configured, sign in with a new email, pick the platform, enter a handle, and choose **Open sample inbox**. This loads synthetic Instagram conversations, TikTok comments on three sample videos, or YouTube comments for that handle without contacting the platform. Outside local development, an unconfigured deployment shows a coming-soon message.

```bash
pnpm seed:demo --email you@example.com
```

The command loads 5 anonymized Instagram creators (posts plus synthetic DMs) from `supabase/fixtures/demo-instagram.json` under that login, creating the user if needed. It only runs against local Supabase and is safe to re-run. Replies to sample conversations are stored locally and never sent to Instagram.

The fixture was generated once with `node scripts/build-demo-fixture.mjs <dataset.json>` from a scraped profile dataset. The raw dataset contains real accounts; don't commit it.

### YouTube integration

Follow the [Google Cloud setup guide](docs/youtube-setup.md) to enable YouTube Data API v3 and create the Google sign-in screen and web credentials. The app requests `https://www.googleapis.com/auth/youtube.force-ssl` to read comments and post public replies after the creator chooses the channel that matches their handle.

The inbox imports the latest 50 published comment threads and the replies YouTube includes with those threads; it does not import DMs or a channel's full comment history. Choose **Check for new YouTube comments** to import the latest comments again. If access is revoked or expires, reconnect the channel from the inbox.

### Instagram integration

1. In the Meta App Dashboard, set up [Instagram API with Instagram Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/). Set the matching `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET` on the server.
2. Set `INSTAGRAM_REDIRECT_URI` to the exact allowed OAuth redirect URI, e.g. `https://your-domain.example/inbox/instagram-callback`. Use the same HTTPS origin for sign-in and the callback so the sign-in and connection cookies are available.
3. Configure the Instagram `messages` webhook field with callback `https://your-domain.example/api/instagram/webhook` and a random secret `INSTAGRAM_WEBHOOK_VERIFY_TOKEN`. Set `INSTAGRAM_WEBHOOK_APP_SECRET` if the Meta app secret used for signing differs from the Instagram Login app secret.
4. Apply the migrations and set the server-only `SUPABASE_SECRET_KEY`. For accounts outside your app roles, request Meta Advanced Access for `instagram_business_basic` and `instagram_business_manage_messages`. Connected accounts must allow message access in Instagram.

The app fetches the profile only after consent. It imports up to the 20 latest messages per conversation (Meta's message-detail limit); old requests or some message types may be unavailable. The inbox opens before the full history finishes importing. The host must support Next.js `after()`; background work is subject to the host's maximum execution time. If history is incomplete, reconnect from the inbox to retry. New DMs and replies go into the same inbox. Replies must be within 24 hours of the last incoming DM. Comments and public posts are not imported. The long-lived credentials are only accessible to the server. If access is revoked or expires, reconnect the account from the inbox.

### TikTok integration

TikTok's public developer platform has no access to comments or DMs, so the app uses the Accounts API in [TikTok API for Business](https://business-api.tiktok.com/portal). Step-by-step setup for the app owner is in [docs/tiktok-setup.md](docs/tiktok-setup.md).

1. Set `TIKTOK_APP_ID` and `TIKTOK_APP_SECRET` from the app's Basic Information page.
2. Set `TIKTOK_REDIRECT_URI` to the redirect URL registered on the app, e.g. `https://your-domain.example/inbox/tiktok-callback/` (TikTok requires HTTPS and the trailing slash).
3. Set `TIKTOK_AUTHORIZATION_URL` to the TikTok account holder authorization link shown on the app page. The app adds the `state` itself.
4. Apply the migrations and set `SUPABASE_SECRET_KEY`.

Creators need a TikTok Business account. After consent, the app imports public comments (with up to three replies each) from the 20 most recent videos, one inbox conversation per comment. Replies post publicly under the comment. Sign-ins are stored in the same server-only credentials table as Instagram and renewed automatically (sign-ins last a day, renewals a year). DMs are not imported: TikTok's Business Messaging API needs separate access from TikTok. New comments arrive with the [background sync](#background-sync); comment webhooks are not wired up yet.

### Background sync

`/api/cron/social-sync` renews sign-ins that are close to expiring and re-imports each connected account (Instagram messages and comments, Facebook Page comments, TikTok and YouTube comments), about once an hour per account. `vercel.json` schedules it every 15 minutes; elsewhere, call it with `Authorization: Bearer $CRON_SECRET` from any scheduler. The route needs `CRON_SECRET` and `SUPABASE_SECRET_KEY` and returns 503 without them. Overlapping runs don't sync the same account twice.

When a platform limits requests, the account waits for the platform's `Retry-After` (or backs off from 15 minutes up to a day) before retrying; other failures back off the same way. An expired or revoked sign-in stops syncing until the account is connected again. **Settings > Social accounts** shows when each account last synced and any sync problem.

### Inbox triage

Demo seeding, Instagram imports and incoming messages, and TikTok and YouTube comment imports classify threads as spam, sales leads (buying, booking or paid partnerships), follow up (at least four incoming messages or comments), or low priority, in that precedence. Only incoming messages and comments count toward traffic. A creator's **Move to** choice takes precedence over automatic sorting.

By default triage uses local keyword rules. To enable Claude classification for live messages and comments, set the server-only `ANTHROPIC_API_KEY` (model defaults to `claude-haiku-5-5`; override with `TRIAGE_MODEL`). This sends up to eight recent incoming message or comment excerpts to Anthropic. The sample inbox uses only local rules, and if Anthropic is unavailable, live triage falls back to rules.

Run `pnpm triage` with the server's Supabase environment to classify existing or pending conversations. Run `pnpm triage:eval` to score the rules against the labeled demo fixture without making network calls.

Run `pnpm triage:eval --live` with `ANTHROPIC_API_KEY` in the environment or `.env.local` to score Claude against the same fixture. The command reports how many threads fell back to keyword rules and exits nonzero if any did. Configured Claude calls that fall back also emit a server warning without logging message content or credentials.

### Suggested replies

Set server-only `ENABLE_AI_REPLY_DRAFTS=true` and `ANTHROPIC_API_KEY` to enable editable suggestions when creators open eligible unanswered messages or comments. The feature sends bounded excerpts of the target conversation, recent creator-written replies from the same account and channel type, and public captions to Anthropic. It defaults to Claude Haiku (override with `REPLY_DRAFT_MODEL`). The app only generates on open, caches a successful draft for the same incoming message, and never sends it automatically. Without a provider or on failure, creators can still write and send a reply manually.

## How auth works

| Piece                                       | Purpose                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `proxy.ts` / `lib/supabase/proxy.ts`        | Refreshes the session cookie, redirects signed-out users away from `/inbox` and `/settings` |
| `app/(auth)/login`                          | Magic-link form (server action)                                                             |
| `app/auth/confirm`                          | Verifies the magic-link `token_hash`, sets the session                                      |
| `lib/auth/session.ts`                       | `getCurrentUser()` / `requireUser()` for server components (uses `getClaims()`)             |
| `lib/auth/routes.ts`                        | Protected routes and `next` redirect sanitizing (no open redirects)                         |
| `supabase/migrations/*_create_profiles.sql` | `public.profiles` row per user, created by trigger, RLS: self read/update                   |

## Scripts

| Command                 | Description                                                      |
| ----------------------- | ---------------------------------------------------------------- |
| `pnpm dev`              | Dev server                                                       |
| `pnpm build`            | Production build                                                 |
| `pnpm lint:fix`         | ESLint + Prettier auto-fix                                       |
| `pnpm ts`               | Type check                                                       |
| `pnpm test:unit`        | Unit tests (`*.unit.test.ts`)                                    |
| `pnpm test:integration` | Tests against the local Supabase stack (`*.integration.test.ts`) |
| `pnpm seed:demo`        | Load demo inbox data for `--email` (local only)                  |
| `pnpm supabase:types`   | Regenerate `lib/supabase/database.types.ts`                      |

## Hosted Supabase setup

1. Apply migrations: `supabase link --project-ref <ref>` then `supabase db push` (or paste the migration into the SQL editor).
2. Authentication > URL Configuration: set Site URL and add redirect URLs for each environment, e.g. `https://<domain>/**`, `http://127.0.0.1:3000/**`.
3. Authentication > Email Templates > Magic Link and Confirm signup: use the HTML in `supabase/templates/` (links must go to `/auth/confirm?token_hash=...`).
4. Authentication > SMTP: configure a real provider (e.g. Resend, SES). The built-in sender is rate-limited and only for testing.
5. Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (and optionally `NEXT_PUBLIC_SITE_URL`) in the deployment environment.
