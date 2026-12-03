# Testing Report

What is tested, the latest results, and what is not covered yet. Results are from CI on the commits merged on 2026-12-03 (`6824eb1`, merged as `97c33b0`) unless a line says otherwise.

## Results

| Suite                           | Size                    | Latest result                                                                        | Runs where                                         |
| ------------------------------- | ----------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------- |
| Unit and component (Vitest)     | 25 files, 274 tests     | all pass                                                                             | CI `build` job; `npm run test -- --run`            |
| Edge Function tests (Deno)      | 41 tests                | all pass                                                                             | CI `build` job; `npm run test:deno`                |
| Edge Function type-check        | all functions           | pass                                                                                 | CI `build` job (`deno check`)                      |
| Database: migrations from empty | 67 migrations           | apply cleanly in order                                                               | CI `Database migrations + SQL tests`               |
| Database: SQL tests             | 13 files                | all pass                                                                             | same job; `scripts/db-harness.sh`                  |
| Checkout concurrency            | 2 scenarios             | pass                                                                                 | same job; `scripts/test-checkout-concurrency.sh`   |
| Typecheck, ESLint, Prettier     | whole repo              | pass                                                                                 | CI `build` job                                     |
| Production build + SEO files    | —                       | pass                                                                                 | CI `build` job                                     |
| `npm audit --omit=dev`          | runtime dependencies    | 0 vulnerabilities                                                                    | CI `build` job                                     |
| Secret scan, CodeQL             | whole repo              | pass                                                                                 | CI                                                 |
| Lighthouse (advisory)           | 5 pages                 | thresholds met: performance ≥ 0.7, accessibility ≥ 0.9                               | CI `Lighthouse CI`                                 |
| Playwright E2E                  | 22 spec files           | **not run in CI** (no test backend configured)                                       | CI `build` job when `E2E_SUPABASE_*` secrets exist |
| Live smoke (`@live` specs)      | 2 spec files, read-only | 10 of 10 pass against production after both deploys (run at 00:30 UTC on 2026-12-03) | nightly `live-smoke.yml`; also run by hand         |

### What the database tests prove

| File                                                                               | Proves                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `checkout_and_rls.sql`                                                             | `place_order` re-prices from the database and decrements stock; the same idempotency key returns the same order without a second decrement; another customer cannot replay someone's key; overselling is rejected and leaves stock untouched; guest lookup, audit and role isolation, all through the `anon` / `authenticated` roles |
| `place_order_security.sql`                                                         | security and behaviour of `place_order` and `update_order_status`                                                                                                                                                                                                                                                                    |
| `guest_order_rls.sql`                                                              | `guest_orders` has no client access; `lookup_guest_order` is service-role only                                                                                                                                                                                                                                                       |
| `discount_validation.sql`                                                          | `validate_discount_code`: active, expired, minimum purchase and inactive codes                                                                                                                                                                                                                                                       |
| `return_resolution.sql`                                                            | returns are admin-only, follow valid transitions only, and completing a cancellation cancels the order and restores stock atomically                                                                                                                                                                                                 |
| `admin_policies.sql`                                                               | admins can read customers and order lines (the regression that broke Admin → Customers)                                                                                                                                                                                                                                              |
| `admin_ops_hardening.sql`                                                          | inventory lock function, order status transition map, single history writer, percentage discount cap                                                                                                                                                                                                                                 |
| `review_columns.sql`, `review_customer_embed.sql`, `review_authors_visibility.sql` | review photos and helpful counts, the customer link reviews rely on, and which author fields are public                                                                                                                                                                                                                              |
| `product_indexes.sql`                                                              | the five catalogue filter and sort indexes exist                                                                                                                                                                                                                                                                                     |
| `production_drift_and_cron.sql`                                                    | the 066 and 067 repairs: customers can read their orders again, stock can't go negative, cron jobs use the Vault helper and fail loudly without secrets                                                                                                                                                                              |
| `function_privileges.sql`                                                          | the public API can call only allowlisted `SECURITY DEFINER` functions, triggers still fire, anon cannot place an order directly                                                                                                                                                                                                      |

The concurrency test fires 20 parallel orders at a product with 5 in stock (exactly 5 succeed, stock ends at 0) and 10 parallel submits of the same cart and key (exactly 1 order).

### Checked against production (2026-12-03)

These ran on the live database in ways that leave no data behind:

- All 48 database functions match the tested build byte for byte (two older ones differ only by Windows line endings).
- A checkout inside a rolled-back transaction: order `NRV-100000`, total 1,150 EGP, the retry with the same key returned the same order, stock went 40 → 39, then everything was rolled back. Only the order-number sequence advanced.
- A signed-in user can query `orders` again (it raised "permission denied" before 066).
- After 068: anon cannot execute `place_order_with_idempotency`; the service role can; only 2 `SECURITY DEFINER` functions remain callable without signing in.
- The deployed `create-order` (version 44) is identical to the repository, file for file.
- The four Edge Functions deployed without source in the repository were read from production. `payment-webhook` let anyone mark an order paid or failed (SECURITY_AUDIT.md S-13); no order shows any sign of it. PR #28 replaces it with a retired version that `tests/deno/payment_webhook.test.ts` keeps inert: every request gets 410 and the code has no database access.

## Not covered

| Gap                                                | Risk                                                                                           | To close it                                                                                                                                                                      |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Playwright E2E never runs in CI                    | UI regressions in checkout, account and admin flows reach production unnoticed                 | Create a staging Supabase project, set `E2E_SUPABASE_URL` / `E2E_SUPABASE_ANON_KEY` and `PREVIEW_URL` ([DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md#7-a-new-environment-staging)) |
| `create-order` handler has no request-level test   | the 2026-12-03 bug (an error after every successful order) was only caught by reading the code | Export the handler and test it with a stubbed Supabase client; a source guard (`tests/deno/request_headers.test.ts`) covers that one bug class today                             |
| No real order placed on production after the fixes | the full path (browser → function → database → email) is proven in parts, not end to end       | Owner: place one COD order and cancel it in admin                                                                                                                                |
| Emails                                             | production's `email_logs` is empty; Resend secrets could not be confirmed                      | Owner: check the secrets, then the order email from the step above                                                                                                               |
| Preview deployments fail on every pull request     | reviewers cannot click through a change before merging                                         | Read the Vercel build log; set Preview environment variables                                                                                                                     |
| Load                                               | only the concurrency test; no traffic test                                                     | A short k6 or Artillery run against staging before a big campaign                                                                                                                |
| Arabic                                             | the storefront is English-only (the Arabic locale was removed before this audit)               | Product decision                                                                                                                                                                 |

## Running the suites locally

```sh
npm ci
npm run ci                      # typecheck, lint, unit tests, build
npm run test:deno               # needs Deno 2
PGHOST=localhost PGUSER=postgres scripts/db-harness.sh          # needs psql + Postgres 15+
PGHOST=localhost PGUSER=postgres scripts/test-checkout-concurrency.sh
npm run test:e2e                # needs the app and a test backend
```
