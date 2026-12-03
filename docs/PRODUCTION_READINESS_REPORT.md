# Production Readiness Report

**Store:** NERVE Concept Store, www.nerveey.shop
**Audit:** 2026-12-02 to 2026-12-03
**Verdict:** **Ready to take cash-on-delivery orders**, once the five checks under [Before announcing the store](#before-announcing-the-store) are done. Before 2026-12-03 no order could be placed: the checkout function had failed on every call since migration 036 reached production (the last order is from 2026-08-30).

## What was wrong, and what changed

| #   | Problem in production                                                                                                                                                                                                                                                                                                  | Since                            | Fixed by     | Verified                                                                                                   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------- |
| 1   | **No order could be placed.** The checkout database function from migration 036 failed on every call (the last order is dated 2026-08-30), and the idempotency wrapper from 018 was racy                                                                                                                               | migration 036                    | 063 (PR #26) | SQL tests, concurrency test, rolled-back order on the live database                                        |
| 2   | **Signed-in customers could not load their orders or profile, and the admin check always failed** ("permission denied for table admin_users")                                                                                                                                                                          | an early text of 054             | 066 (PR #26) | live database, as a signed-in role                                                                         |
| 3   | **Anyone with the public key could place orders, read customer emails and carts, and mint unsubscribe links** through internal database functions                                                                                                                                                                      | since each function was created  | 068 (PR #27) | live database privileges, security advisor                                                                 |
| 4   | **Back-in-stock and abandoned-cart emails failed on every run** (`vault.get_secret()` does not exist on Supabase)                                                                                                                                                                                                      | 2026-09-24                       | 067 (PR #26) | now fails with a clear message until the owner sets the Vault secrets                                      |
| 5   | Two catalogue views bypassed row level security; stock could go negative                                                                                                                                                                                                                                               | —                                | 066          | live database                                                                                              |
| 6   | The rate limiter could be reset with made-up tokens; retries could send duplicate confirmation emails                                                                                                                                                                                                                  | —                                | PR #26       | Deno tests                                                                                                 |
| 7   | Bag quantities could double at checkout and removed items came back; admin Returns could not save                                                                                                                                                                                                                      | —                                | PR #26       | unit and SQL tests                                                                                         |
| 8   | **The repository's `create-order` answered "could not place your order" after every successful order.** Production ran a different copy, so merging PR #26 put this live                                                                                                                                               | 00:07–00:22 UTC, 2026-12-03      | PR #27       | deployed function identical to the repo; function logs show no checkout request in that window             |
| 9   | **Anyone who knew an order's id could mark it paid or failed** through a leftover `payment-webhook` function that was never in the repository: one request header switched off its signature check. A paid-looking cash order may not get its cash collected, and it stops counting toward the cap on open cash orders | current code deployed 2026-09-23 | PR #28       | Deno tests; local run answers 410. No sign of use in production: all orders `pending`, none with `paid_at` |

Full details: [SECURITY_AUDIT.md](./SECURITY_AUDIT.md), [FEATURE_AUDIT.md](./FEATURE_AUDIT.md), [TESTING_REPORT.md](./TESTING_REPORT.md).

## Evidence

- **Repository = production.** All 67 migrations (001 to 068, there is no 058) are recorded in production; all 48 database functions match the tested build; the deployed `create-order` matches the repository file for file.
- **Checkout works on the live database.** A rolled-back test placed order `NRV-100000` (1,150 EGP), returned the same order for the same key, and decremented stock before rolling back.
- **Tests:** 274 unit tests, 41 Edge Function tests, 13 SQL test files on a database built from every migration, the oversell and double-submit concurrency test, and 10 live smoke checks against www.nerveey.shop after both deploys. All pass.
- **Security advisor:** errors down from 4 to 2 (both intentional views); functions callable without signing in down from 20 to the 2 the storefront needs.

## Before announcing the store

1. **Email.** Check the Edge Function secrets `RESEND_API_KEY`, `RESEND_FROM_EMAIL` (on a domain verified in Resend) and `STORE_URL`. Production's email log is empty, so no email is known to have gone out. Without them orders still work, but guests never receive their tracking link.
2. **One real order.** Place a cash-on-delivery order on the live site, confirm the success page and the email, then cancel it in Admin → Orders (this restocks it).
3. **Admin accounts.** The `super_admin` signs in with a `.test` address that cannot receive a password reset. Move it to a real mailbox and turn on MFA for both admin accounts.
4. **Leaked-password protection.** Supabase → Authentication → Attack Protection.
5. **Payment webhook retired.** After PR #28 is merged, Supabase → Edge Functions → `payment-webhook` should show a new version with JWT verification on. Then delete it with the other leftovers below.

## Owner actions

| Priority      | Action                                                                                                                                                            | Where                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Before launch | The five checks above                                                                                                                                             | Supabase, live site                                                      |
| Soon          | Delete the leftover Edge Functions `payment-webhook` (retired by PR #28), `create-payment`, `security-test` and `process-order-notifications`; nothing calls them | Supabase → Edge Functions                                                |
| Soon          | Check backup retention and consider point-in-time recovery; there is no other copy of the orders                                                                  | Supabase → Database → Backups                                            |
| Soon          | Require the `build` and `Database migrations + SQL tests` checks before merging to `main`; today a red pull request can be merged, and merging deploys it         | GitHub → Settings → Rules                                                |
| When ready    | Turn on back-in-stock and abandoned-cart emails (Vault secrets plus `CRON_SECRET`); this emails real customers                                                    | [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md#3-scheduled-jobs)            |
| When ready    | A staging Supabase project and `PREVIEW_URL` / `E2E_SUPABASE_*` in GitHub, so the 22 Playwright specs run before each merge                                       | [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md#7-a-new-environment-staging) |
| When ready    | Fix Vercel preview deployments (they fail on every pull request); set the Preview environment variables                                                           | Vercel                                                                   |
| Housekeeping  | Turn on Dependency graph so the dependency review check can pass                                                                                                  | GitHub → Settings → Code security                                        |
| Decision      | Data retention (the cleanup jobs from migration 007 are not in production), Arabic storefront, reviewer names shown in full                                       | —                                                                        |

## Status by area

| Area                                       | Status          | Notes                                                                                                                                    |
| ------------------------------------------ | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Storefront browsing, product pages, search | ✅              | Live smoke after the deploys                                                                                                             |
| Bag and checkout                           | ✅              | Fixed; one real order still to be placed by the owner                                                                                    |
| Payments                                   | ✅              | Cash on delivery only; no card data anywhere. The leftover `payment-webhook` could mark orders paid; PR #28 retires it                   |
| Orders and fulfilment                      | ✅              | Status transitions, restock on cancel or refund, tracking                                                                                |
| Admin dashboard                            | ✅              | Admin check fixed; figures come from the database                                                                                        |
| Database, RLS, functions                   | ✅              | Every migration rebuilt and tested in CI; production matches                                                                             |
| Security                                   | ✅ with actions | See the owner actions; advisor findings explained in SECURITY_AUDIT.md                                                                   |
| Email                                      | ⚠️              | Code ready and idempotent; secrets unconfirmed; scheduled emails off by design                                                           |
| Arabic / English                           | ⚠️              | English only; Arabic was removed before this audit                                                                                       |
| Performance, accessibility, SEO            | ✅              | Lighthouse thresholds met on 5 pages; sitemap and robots checked on every build; security headers and CSP set                            |
| Testing                                    | ⚠️              | Strong unit, database and live checks; browser E2E not running in CI                                                                     |
| Deployment                                 | ✅              | Merge to `main` deploys frontend, database and functions automatically; the two failing GitHub deploy workflows are now manual fallbacks |
| Monitoring                                 | ⚠️              | Nightly live smoke and daily uptime checks in GitHub Actions; Sentry reports errors when its DSN is set (not confirmed)                  |
| Backups and rollback                       | ⚠️              | Rollback steps documented; backup retention to be checked by the owner                                                                   |

## Lessons for future releases

- **Merging is deploying.** The Supabase GitHub integration applies migrations and redeploys functions on every merge to `main`. Anything edited directly in production is overwritten by the repository on the next merge, so changes belong in the repository first.
- **Never edit a migration that has run.** Production had recorded different files under the same numbers (041, 056, 057), which is how the drift in rows 2 and 5 started.
- **New `SECURITY DEFINER` functions are public by default on Supabase.** Revoke and grant explicitly; CI now fails if one slips through.
