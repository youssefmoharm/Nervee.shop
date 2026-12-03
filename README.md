# NERVE Concept Store

The online store for NERVE, a contemporary Egyptian streetwear label (EST 2026, Alexandria). Live at **[www.nerveey.shop](https://www.nerveey.shop/)**.

Shoppers browse the catalogue, check out as a guest or with an account, and pay cash on delivery anywhere in Egypt. The team runs the store from an admin dashboard: products, stock, orders, returns, customers, discount codes, newsletter and contact messages.

> **Status (2026-12-03):** production ready for cash-on-delivery sales, with the owner actions listed in [docs/PRODUCTION_READINESS_REPORT.md](./docs/PRODUCTION_READINESS_REPORT.md#owner-actions). Read that report first.

## Stack

| Layer     | Technology                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------------ |
| Frontend  | React 18, TypeScript 5.9, Vite 8, Tailwind CSS 3, React Router 7                                       |
| Backend   | Supabase: PostgreSQL 17 with row level security, Auth, Storage, Edge Functions (Deno), pg_cron, pg_net |
| Email     | Resend, called from Edge Functions                                                                     |
| Hosting   | Vercel (frontend), Supabase project `gfmxvvjqlhrnmidutjwx` (eu-west-1)                                 |
| Payments  | Cash on delivery only. No card payments are taken or stored.                                           |
| Telemetry | Sentry (frontend and Edge Functions, optional), Google Analytics and Meta Pixel after cookie consent   |

## How a release reaches production

Merging a pull request into `main` deploys it; there is no manual step.

1. **Vercel** builds `main` and serves it at www.nerveey.shop.
2. **The Supabase GitHub integration** applies any new file in `supabase/migrations/` to the production database and redeploys the Edge Functions that changed. It only deploys functions that have a `[functions.<name>]` section in `supabase/config.toml`, so give every new function one.

So a migration or function change is live about a minute after the merge. `main` has no branch protection, so nothing stops a pull request with failing CI from being merged and deployed: wait for green. See [docs/DEPLOYMENT_GUIDE.md](./docs/DEPLOYMENT_GUIDE.md) for secrets, scheduled jobs, verification and rollback.

## Quick start

Requirements: Node.js 22.12 or newer (see `.nvmrc`), npm 10+. A Supabase project is only needed to run the app against real data.

```sh
git clone https://github.com/youssefmoharm/Nervee.shop.git
cd Nervee.shop
nvm use            # Node 22.12+
npm ci
cp .env.example .env.local   # then fill in the two Supabase values
npm run dev        # http://localhost:5173
```

`.env.local` needs only:

```env
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<publishable anon key>
```

Everything prefixed `VITE_` ends up in the browser bundle, so never put a secret there. Server secrets live in Supabase (see [docs/DEPLOYMENT_GUIDE.md](./docs/DEPLOYMENT_GUIDE.md#edge-function-secrets)). The full list is in [docs/ENVIRONMENT_VARIABLES.md](./docs/ENVIRONMENT_VARIABLES.md).

## Scripts

| Command                                | What it does                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------- |
| `npm run dev`                          | Vite dev server                                                                             |
| `npm run build`                        | Type-check, production build, sitemap, and a check that no placeholder images ship          |
| `npm run ci`                           | What CI runs for the app: typecheck, lint, unit tests, build                                |
| `npm run test -- --run`                | Unit and component tests (Vitest, Testing Library, MSW)                                     |
| `npm run test:deno`                    | Edge Function unit tests (Deno)                                                             |
| `scripts/db-harness.sh`                | Builds a throwaway Postgres from every migration and runs the SQL tests (needs `psql`)      |
| `scripts/test-checkout-concurrency.sh` | Oversell and double-submit test against the harness database                                |
| `npm run test:e2e`                     | Playwright end-to-end tests (need a running app and a test backend; `@live` specs excluded) |
| `npm run lint` / `npm run format`      | ESLint / Prettier                                                                           |

## Project layout

```
src/
  pages/            storefront pages; pages/Admin/* is the admin dashboard
  components/       shared UI
  context/          auth, admin, cart, wishlist, comparison, toast providers
  services/         all Supabase access (one service per domain)
  lib/              helpers: checkout totals, Egyptian validation, i18n, analytics, SEO
supabase/
  migrations/       001_… to 068_… (no 058), applied in order, never edited after they run
  functions/        Edge Functions, one folder each; _shared/ holds common code
  tests/database/   SQL tests run by scripts/db-harness.sh and CI
  tests/harness/    stand-ins for Supabase-only roles and extensions
  seed.sql          sample catalogue for local and preview databases
tests/
  e2e/              Playwright specs
  deno/             Deno tests that sit outside a function folder
scripts/            harness, concurrency test, migration bundler, SEO and build checks
docs/               guides and the audit reports listed below
```

## Checkout in one paragraph

The browser never decides a price. `create-order` (an Edge Function) validates the request, rate-limits it, and calls the `place_order_with_idempotency` database function with the service role. That function locks the stock rows, re-prices every line from `products.price`, applies the discount and shipping rules, writes the order, and returns the same order again if the shopper retries with the same idempotency key. Guests get a tracking link in the confirmation email (once the Resend secrets are set); signed-in customers see the order under **Account → Orders**. Only the Edge Function can call the checkout function; the public API cannot (migration 068).

## Database

- 67 migrations in `supabase/migrations/` (001 to 068; there is no 058), all recorded in production. Never edit one that has run; add a new one.
- Row level security is on for every table (38 of 38 in production). Customers see their own rows, admins (rows in `admin_users`) see everything, anonymous visitors see the catalogue and reviews.
- `supabase/tests/database/*.sql` covers checkout, RLS, guest orders, returns, discounts, reviews, admin operations, function privileges and the production drift repairs. CI builds a fresh database from all migrations and runs them on every pull request.
- If the Supabase CLI cannot reach the database, `node scripts/build-migration-bundle.mjs 066 068` prints one all-or-nothing SQL transaction that applies those migrations and records them, for the SQL editor.

## Edge Functions

| Function                                          | Called by                                                           | Auth                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------- |
| `create-order`                                    | Checkout page                                                       | Public, rate-limited; guest or signed in              |
| `verify-guest-order`, `resend-guest-verification` | Track-order page                                                    | Public, needs email + order number + token            |
| `request-return`                                  | Account → order page                                                | Order owner (the function also accepts a guest token) |
| `update-order-status`                             | Admin → Orders                                                      | Admin JWT                                             |
| `process-restock`                                 | Admin stock updates                                                 | Admin JWT                                             |
| `send-email`                                      | Other Edge Functions                                                | Service role or admin JWT                             |
| `send-back-in-stock`, `process-abandoned-carts`   | pg_cron (hourly / daily)                                            | `x-cron-secret`, service role or admin                |
| `record-abandoned-cart`                           | Bag                                                                 | Public, rate-limited                                  |
| `contact`, `create-support-ticket`, `chat-ai`     | Contact page, newsletter form, support chat                         | Public, rate-limited                                  |
| `auth-sign-in`, `auth-sign-up`                    | Login and register pages                                            | Public; production runs older copies (below)          |
| `handle-unsubscribe`                              | Unsubscribe page (links in emails)                                  | Unsubscribe token, no rate limit                      |
| `back-in-stock`                                   | Nothing: the product page writes `back_in_stock_requests` directly  | Public, rate-limited                                  |
| `log-admin-activity`                              | Nothing, and not deployed: a database trigger records admin changes | Admin JWT                                             |
| `payment-webhook`                                 | Nothing: retired, refuses every request (410)                       | JWT required                                          |

Per-function JWT settings are in `supabase/config.toml`, and only the functions listed there are deployed from this repository. `auth-sign-in` and `auth-sign-up` are not listed, so production still runs copies deployed manually on 2026-09-20 that differ from these files. Login and sign-up work: the register page falls back to Supabase Auth because the sign-up copy rejects every request, and the login page signs in through Supabase Auth after the sign-in copy accepts the password. See [SECURITY_AUDIT.md](./docs/SECURITY_AUDIT.md) A-13.

## Security

- Row level security on every table; SQL tests prove a customer sees only their own orders and no `admin_users` rows.
- Checkout and email helpers run only with the service role (068). `supabase/tests/database/function_privileges.sql` fails CI if a new `SECURITY DEFINER` function becomes callable from the public API without being reviewed.
- Rate limits on every public Edge Function except the token-gated unsubscribe link, keyed by IP when the caller's token cannot be verified. Sign-in and sign-up are the exception until A-13 is settled: production's older copies key their limit on a header the caller controls, so Supabase Auth's own rate limits are what protect them.
- Server-side price, stock and discount checks; idempotent order creation; no card data anywhere.
- Secret scanning (gitleaks), CodeQL and `npm audit` run in CI.

Findings, fixes and accepted risks: [docs/SECURITY_AUDIT.md](./docs/SECURITY_AUDIT.md).

## Documentation

| Document                                                                     | Read it for                                               |
| ---------------------------------------------------------------------------- | --------------------------------------------------------- |
| [docs/PRODUCTION_READINESS_REPORT.md](./docs/PRODUCTION_READINESS_REPORT.md) | Go-live verdict, what was fixed, owner actions            |
| [docs/DEPLOYMENT_GUIDE.md](./docs/DEPLOYMENT_GUIDE.md)                       | Releases, secrets, scheduled jobs, verification, rollback |
| [docs/SECURITY_AUDIT.md](./docs/SECURITY_AUDIT.md)                           | Security findings and their status                        |
| [docs/TESTING_REPORT.md](./docs/TESTING_REPORT.md)                           | What is tested, latest results, gaps                      |
| [docs/FEATURE_AUDIT.md](./docs/FEATURE_AUDIT.md)                             | Every feature, how it was checked, known gaps             |
| [docs/DOCUMENTATION_INDEX.md](./docs/DOCUMENTATION_INDEX.md)                 | All other guides (setup, email, images, brand book)       |

## Contributing

Work on a branch, open a pull request, and wait for CI. A database change is a new migration plus a test in `supabase/tests/database/`. See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

Proprietary. NERVE Concept Store © 2026.
