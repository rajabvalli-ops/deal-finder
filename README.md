# Deal Broker

UK deal discovery and price-intelligence platform (working name).

- Product scope: [`PRODUCT.md`](PRODUCT.md)
- Technical design and roadmap: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)

## Status

Stage 14 (Amazon UK and price drops). Built so far: schema and migrations, repositories, the
deterministic pricing and deal engines, the deal workflow, the retailer adapter framework,
ingestion, deal detection/expiry and scheduled jobs, email + password sign-in with roles, the
admin dashboard, the public site, outbound links through `/go/[code]` with click recording,
search, price alerts with in-app and browser push notifications, and:

- **Amazon UK** through the Amazon Associates Creators API — admins choose ASINs and
  searches to track; every Amazon link carries your Associates tag. Tested against a fake
  API only: it has not been run against Amazon until you add your credentials.
- **Big drops (35%+) and possible price errors (70%+)**, flagged by the deal engine, shown on
  `/price-drops`, and alertable ("alert me about every price error").
- **Auto-publish** per retailer, so deals (and alerts) go out without waiting for an editor.
- **Voucher codes** (`/vouchers`, and on deal pages) with one-tap copy, added by editors.
- **Alert categories and ranks:** devices can follow price errors in chosen categories only;
  points earn ranks (Rookie → Legend) shown on `/points` and beside comments.
- **"Report a problem"** on every deal and voucher; vouchers are switched off automatically
  after three "doesn't work" reports, deal reports go to the admin's Reports queue.

Email notifications wait for an email provider.

### Earning from Amazon before API access: Spotted on Amazon

Set only `AMAZON_ASSOCIATE_TAG`, then add products in Admin → Spotted: paste an Amazon link,
a title and (optionally) why it's worth a look. They appear on `/spotted` and the homepage
with a "See today's price" button that carries your tag. No prices or pictures are shown,
because Amazon only allows those from its API — the form refuses prices. "Tweet this" opens X
with a post written for you.

### Going live with Amazon

1. Join Amazon Associates UK and note your tracking ID (ends in `-21`).
2. In Associates Central → Tools → Creators API, create an application and a credential
   (primary account owner only; the secret is shown once). Amazon may require qualifying
   sales before granting API access — check Associates Central.
3. Set `AMAZON_CREATORS_CREDENTIAL_ID`, `AMAZON_CREATORS_CREDENTIAL_SECRET`,
   `AMAZON_CREATORS_CREDENTIAL_VERSION` and `AMAZON_ASSOCIATE_TAG` (see `.env.example`).
4. Admin → Retailers → Amazon UK → "What to track": add ASINs/links and searches.
5. Set Amazon UK to Active (and tick Auto-publish if you want deals to go out without review).
6. Run `npm run job -- import-catalogue` once and check the result for errors.

Products need 14 days of price history before deals (and alerts) can appear for them.

### Posting deals to X

**Free, no setup beyond push notifications:** each live deal's admin page has "Tweet this
(opens X)", which opens X with the post written for you. With push turned on (below) and
notifications enabled on your phone while signed in as an editor or admin, you also get a
"🚨 Price error — tap to tweet" notification for every big drop and price error. Set
`X_POST_LINKS=amazon` to link straight to Amazon with your tag instead of to your site.

**Fully automatic (paid X API):**

1. In the X developer portal (developer.x.com), create a project and app for the
   @Dealbrokerr account, set its permissions to **Read and write**, and add credit
   (X charges per post — reportedly far more for posts with a link).
2. Generate the **API key and secret** and the account's **access token and secret**, and set
   `X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN`, `X_ACCESS_TOKEN_SECRET`.
3. Optional: `X_DAILY_POST_LIMIT` (default 10), `X_POST_MIN_LEVEL` (`big-drop` default, or
   `price-error`, or `normal` for every deal), `X_POST_LINKS` (`deal-page` default, `amazon`
   to link straight to the retailer with your tag, or `none`), `X_POST_DELAY_MINUTES`
   ("app first": how long a deal waits before it goes to X, default 30, `0` for straight away).
4. Deals then post automatically; editors can also press "Post to X now" on a live deal.
   Add "As an Amazon Associate I earn from qualifying purchases" to the X bio, and mark the
   account as automated in X's settings.

### Posting deals to Discord

1. In your Discord server: channel settings → Integrations → Webhooks → New Webhook (name it
   Deal Broker, pick the channel) → **Copy Webhook URL**. Keep it secret: anyone with it can
   post to the channel.
2. Set `DISCORD_WEBHOOK_URL` and redeploy. New big drops and price errors then post to the
   channel automatically, after the same "app first" delay as X and with the same links.
3. Optional: `DISCORD_POST_MIN_LEVEL` (`big-drop` default, `price-error`, or `normal` for
   every deal) and `DISCORD_DAILY_POST_LIMIT` (default 100). Posts never ping @everyone.

### Turning on "Continue with Google"

1. In Google Cloud Console → APIs & Services → Credentials, create an **OAuth client ID**
   (type: Web application). Fill in the OAuth consent screen (app name Deal Broker, your
   support email) first if asked.
2. Add the authorised redirect URI `https://YOUR-SITE/api/auth/callback/google`.
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` and redeploy. The button then appears on
   the sign-in and sign-up pages. Only the basic profile and email are requested.

### Turning on push notifications

Run `npm run push:keys`, set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`
(a `mailto:` address), and redeploy. Visitors then see "Get price error alerts — no account
needed" on the homepage, `/price-drops` and `/alerts`, with quiet hours per device; signed-in
users also get their own alerts on that device. On iPhone, push works for sites added to the Home Screen (iOS 16.4+).

## Requirements

- Node.js 22 (see `.nvmrc`; Next.js 16 needs ≥ 20.9)
- npm
- PostgreSQL 16

## Getting started

```bash
npm install                 # also generates the Prisma client
cp .env.example .env
docker compose up -d        # PostgreSQL 16 with `dealfinder` and `dealfinder_test` databases
npm run db:migrate          # apply migrations
npm run db:seed             # categories + the development-only mock retailer
npm run import -- --backfill-days 90   # optional: 90 days of fictional price history
npm run dev                 # http://localhost:3000
```

Create an account at `/sign-up`, then make it an admin (roles can never be chosen at
sign-up):

```bash
npm run user:role -- you@example.com ADMIN
```

No Docker? Any PostgreSQL 16 works — create the two databases and set the URLs in `.env`.

## Scripts

| Command                               | What it does                                                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                         | Start the dev server                                                                                                            |
| `npm run build`                       | Production build (needs `NEXT_PUBLIC_SITE_URL`, `BETTER_AUTH_SECRET`)                                                           |
| `npm run start`                       | Serve the production build                                                                                                      |
| `npm run lint`                        | ESLint, including architecture module-boundary rules                                                                            |
| `npm run typecheck`                   | TypeScript (strict)                                                                                                             |
| `npm run format`                      | Format with Prettier (`format:check` to verify only)                                                                            |
| `npm test`                            | Vitest unit tests                                                                                                               |
| `npm run test:coverage`               | Unit tests with coverage (100% required for engines, workflow, adapters and pure helpers)                                       |
| `npm run test:integration`            | Integration tests against `TEST_DATABASE_URL` (a real PostgreSQL database)                                                      |
| `npm run test:e2e`                    | Playwright tests (builds and serves on port 3100 against `DATABASE_URL`)                                                        |
| `npm run check`                       | lint + typecheck + format check + unit tests                                                                                    |
| `npm run db:migrate`                  | Create/apply migrations in development                                                                                          |
| `npm run db:deploy`                   | Apply pending migrations (CI / production)                                                                                      |
| `npm run db:seed`                     | Seed reference data (idempotent)                                                                                                |
| `npm run db:studio`                   | Browse the database with Prisma Studio                                                                                          |
| `npm run import`                      | Run a catalogue import (`--retailer <slug>`, `--backfill-days <n>` for the mock adapter)                                        |
| `npm run job -- <name>`               | Run a background job now: `import-catalogue`, `refresh-prices`, `detect-deals`, `expire-deals`, `process-alerts`, `post-social` |
| `npm run push:keys`                   | Generate the VAPID key pair for browser push notifications                                                                      |
| `npm run user:role -- <email> <role>` | Set an account's role (`USER`, `EDITOR`, `ADMIN`) — the only way to create an admin                                             |

E2E tests run against `DATABASE_URL` and create uniquely-named test accounts, retailers
and products there (prefixed "E2E"/"e2e-"). CI uses a throwaway database; locally, point
`DATABASE_URL` at a database you don't mind accumulating test records in.

First-time Playwright setup: `npx playwright install chromium`. To use an already
installed Chromium instead, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.

## Environment variables

Validated at startup by `src/server/env.ts`; the app refuses to start with invalid
values. See `.env.example` for the full list.

| Name                                                     | Required           | Purpose                                                            |
| -------------------------------------------------------- | ------------------ | ------------------------------------------------------------------ |
| `DATABASE_URL`                                           | Always             | PostgreSQL connection (pooled in production)                       |
| `DATABASE_URL_UNPOOLED`                                  | No                 | Direct connection for migrations; falls back to `DATABASE_URL`     |
| `NEXT_PUBLIC_SITE_URL`                                   | In production      | Public base URL for canonical URLs, metadata and auth              |
| `BETTER_AUTH_SECRET`                                     | In production      | Signs session cookies (≥ 32 characters)                            |
| `CRON_SECRET`                                            | For scheduled jobs | Bearer token for `/api/cron/*` (≥ 32 characters); unset = cron off |
| `TEST_DATABASE_URL`                                      | Integration tests  | Database name must contain "test" — every table is truncated       |
| `AMAZON_CREATORS_CREDENTIAL_ID`, `…_SECRET`, `…_VERSION` | For Amazon         | Creators API credential from Associates Central                    |
| `AMAZON_ASSOCIATE_TAG`                                   | For Amazon         | Your Associates tracking ID, added to every Amazon link            |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | For push           | From `npm run push:keys`; unset = push off                         |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`               | For Google sign-in | OAuth client from Google Cloud; both or neither                    |
| `DISCORD_WEBHOOK_URL`                                    | For Discord        | A channel webhook; unset = no Discord posts                        |

## Database

- Schema: `prisma/schema.prisma`; migrations: `prisma/migrations/`. Money is integer
  pence, percentages are basis points, timestamps are `timestamptz`.
- Integrity rules Prisma can't express (CHECK constraints, partial unique indexes) are in
  the migration SQL and covered by `tests/integration/constraints.test.ts`.
- Only `src/server/db` may import the generated Prisma client; everything else goes through
  repositories and services (enforced by ESLint).
- The seed creates reference categories and, outside production, a clearly fake
  `mock-retailer` (`.invalid` domain). It never creates products or prices.

## Outbound links

Retailer URLs are stored only in `AffiliateLink` rows. Each catalogue import builds them with
the retailer's adapter. Pages link to `/go/<code>`, which records the click and redirects.
To give already-imported products their links, run `npm run import` (or wait for the daily
catalogue job). Clicks are listed under `/admin/clicks`. IP addresses are stored only as a
daily-rotating keyed hash. Details: `docs/ARCHITECTURE.md` §10.

## Background jobs

GitHub Actions (`.github/workflows/scheduled-jobs.yml`) calls `GET /api/cron/<job>` with
`Authorization: Bearer $CRON_SECRET` on the live site — hourly and every 3 hours, which
Vercel's free plan doesn't allow for its own cron. It needs the repository secrets `SITE_URL`
and `CRON_SECRET`; until both are set, runs skip. Run a job by hand from the repository's
Actions tab ("Scheduled jobs" → "Run workflow"). Details: `docs/ARCHITECTURE.md` §8.
Deployment steps: `docs/DEPLOY.md`.

## Module boundaries

`eslint.config.mjs` enforces the layering described in the architecture doc — for
example, UI code cannot import Prisma or retailer adapters, and the pricing and
deal engines cannot import the database or any framework code or read the clock.
`tests/architecture/boundaries.test.ts` checks these rules keep working.
