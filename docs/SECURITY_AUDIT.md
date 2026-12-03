# Security Audit

**Scope:** the storefront, admin dashboard, Supabase database (RLS, functions, views, grants, cron), Edge Functions, CI/CD and production configuration.
**Date:** 2026-12-02 to 2026-12-03.
**Method:** code review; a local PostgreSQL harness that builds the schema from every migration and runs SQL tests as the `anon`, `authenticated` and `service_role` roles; a copy of production with its schema drift reproduced; read-only queries and the Supabase security advisor against production before and after each fix. No production data was changed for testing; checkout was exercised in transactions that were rolled back.

## Summary

| Severity | Fixed | Accepted or owner action |
| -------- | ----- | ------------------------ |
| Critical | 1     | 0                        |
| High     | 4     | 1                        |
| Medium   | 6     | 4                        |
| Low      | 2     | 7                        |

Every fix is verified in production except S-13, which reaches production when PR #28 is merged (see its section for the check). Between 2026-12-02 and 2026-12-03 the Supabase security advisor's errors went from 4 to 2, and the `SECURITY DEFINER` functions anyone could call without signing in went from 20 to the 2 the storefront needs. Every remaining finding is explained under [Accepted and open items](#accepted-and-open-items); 26 of its 30 warnings are functions signed-in users are meant to call (A-03, A-04).

## Fixed

### S-01 Critical: anyone could place orders through the database API

`place_order_with_idempotency` was callable at `/rest/v1/rpc/place_order_with_idempotency` with the public anon key, for any `p_customer_id` and any email. That skipped the `create-order` rate limit, input validation and confirmation email, and every fake order reserved real stock. Migration 063 had revoked it only `FROM PUBLIC`, but Supabase grants functions in `public` to `anon` and `authenticated` directly.

**Fix:** migration 068 revokes `EXECUTE` from `anon` and `authenticated`; only the service role (used by `create-order`) keeps it. **Verified:** `has_function_privilege('anon', …)` is false in production; `function_privileges.sql` proves an anon call is refused.

### S-02 High: customer emails and carts readable by anyone

`find_abandoned_carts_for_email` and `find_back_in_stock_notifications` returned customer emails and cart contents to the anon key. **Fix:** 068. **Verified** in production.

### S-03 High: signed-in customers and the admin check failed with "permission denied for table admin_users"

Production had run an early text of migration 054 that revoked `SELECT` on `admin_users` from `authenticated`. Every RLS policy shaped `auth.uid() IN (SELECT user_id FROM admin_users)` then raised an error for signed-in users: customers could not load orders or their profile, and the dashboard's admin check always failed. **Fix:** migration 066 grants `SELECT` back; RLS still limits each user to their own `admin_users` row. **Verified:** a signed-in customer reads `orders` without error and sees no `admin_users` rows, and an admin sees only their own row (`production_drift_and_cron.sql`).

### S-04 High: an admin account with a password in the public repository

An earlier version of migration 059 created an admin account with a password written in the file, and the repository is public. **Fix:** 059 now only promotes an existing account (PR #26). **Verified (2026-12-03):** neither production admin account accepts that password. See A-06 for the remaining admin-account work.

### S-05 Medium: unsubscribe tokens, email logs and pending emails open to anyone

`create_unsubscribe_token`, `log_email_send`, `should_send_email` and the `mark_*` functions were callable with the anon key: anyone could mint an unsubscribe link for any address, learn who had unsubscribed, write fake log rows or stop pending emails. **Fix:** 068.

### S-06 Medium: catalogue views ignored row level security

`product_availability` and `product_review_stats` had been recreated in production without `security_invoker` (advisor error `security_definer_view`). **Fix:** 066. Anonymous visitors see the same rows as before (checked on production inside a rolled-back transaction).

### S-07 Medium: rate limits could be reset with made-up tokens

The Edge Function rate limiter keyed requests by the bearer token before verifying it, so a new random token gave a new, empty bucket. **Fix:** unverified tokens fall back to the client IP (`_shared/ratelimit.ts`, PR #26), with a regression test.

### S-08 Medium: stock could go negative

The `valid_stock` check constraint never reached production. **Fix:** 066 (production had no negative rows).

### S-09 Medium: guest order lookup accepted short tokens

**Fix:** `lookup_guest_order` requires a token of at least 32 characters and compares it without leaking timing (062, 063). Covered by `guest_order_rls.sql`.

### S-10 Medium: scheduled jobs pointed at production from every environment

Migration 032 hard-coded the production project URL into the cron jobs, so a staging database built from the migrations would have called production functions. **Fix:** 067 reads the URL from Vault per environment.

### S-11 Low: trigger function with a mutable search_path

`update_conversation_on_message` (advisor `function_search_path_mutable`). **Fix:** 068.

### S-12 Low: deploy workflow would weaken production

`supabase-deploy.yml` deployed every function with `--no-verify-jwt` (switching off the gateway JWT check for `send-email`, `update-order-status` and others) and ran `seed.sql` against production on every release. It never succeeded because its secrets are missing. **Fix:** it is now a manual fallback that honours `supabase/config.toml` and never seeds production.

### S-13 High: anyone could mark an order paid or failed

Production ran a `payment-webhook` Edge Function that was never in this repository, deployed without a JWT check. It verified a Paymob HMAC only when the `x-payment-provider` header was missing or `paymob`; any other value skipped the check. It also took the order id and the status from fields the signature did not cover. So anyone who knew an order's id (every customer knows their own) could set `payment_status` to `paid` or `failed`. The admin order list would then show an unpaid cash order as paid, and the order stopped counting toward the cap on open cash-on-delivery orders in `place_order`, so one person could keep reserving stock. Production showed no sign of use on 2026-12-03: all 3 orders `pending`, no `paid_at`, no webhook rows in `order_status_history`, no `payment_attempts`.

**Fix (PR #28):** `supabase/functions/payment-webhook/` is now in the repository as a retired endpoint that answers 410 to every request and has no database access, and `config.toml` requires a JWT for it. The next deploy replaces the deployed code. `tests/deno/payment_webhook.test.ts` keeps it inert. **Check after the merge:** Edge Functions → `payment-webhook` shows a new version with JWT verification on, and its source is the short retired handler. Then delete the function (A-08).

## Accepted and open items

| ID   | Severity | Item                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Status / action                                                                                                              |
| ---- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| A-01 | Medium   | `review_authors` view (advisor error): anyone can list the first and last name and user id of every customer who wrote a review. Intentional since 039 so reviews show a name.                                                                                                                                                                                                                                                                                                                                       | Accepted. Option: show first name and last initial only.                                                                     |
| A-02 | Low      | `product_stock_status` view (advisor error): exposes each product's lowest stock count to anonymous visitors. Signed-in customers can already read exact stock.                                                                                                                                                                                                                                                                                                                                                      | Accepted. The storefront only needs `is_low_stock`; the count column could be dropped.                                       |
| A-03 | Low      | `validate_discount_code` and `vote_review_helpful` are callable without signing in (needed by guest checkout and the "helpful" button). Codes can be probed and votes stuffed; neither is rate-limited.                                                                                                                                                                                                                                                                                                              | Accepted. Move both behind an Edge Function with the shared rate limiter if abuse appears.                                   |
| A-04 | Low      | 26 `SECURITY DEFINER` functions callable by signed-in users (advisor warnings). Each checks `auth.uid()` or `admin_users` itself.                                                                                                                                                                                                                                                                                                                                                                                    | Accepted. `function_privileges.sql` fails CI if the list grows without review.                                               |
| A-05 | Low      | `pg_net` installed in the `public` schema (advisor warning). Moving it means dropping and recreating a Supabase-managed extension.                                                                                                                                                                                                                                                                                                                                                                                   | Accepted.                                                                                                                    |
| A-06 | High     | Admin accounts: two in production, neither has MFA, and the `super_admin` uses a `.test` address that cannot receive a password-reset email.                                                                                                                                                                                                                                                                                                                                                                         | **Owner:** move the super_admin to a real mailbox, enrol both admins in MFA (Auth → MFA).                                    |
| A-07 | Medium   | Leaked-password protection is off (advisor warning).                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | **Owner:** Authentication → Attack Protection.                                                                               |
| A-08 | Low      | Edge Functions deployed in production without source in this repository, reviewed from their deployed code on 2026-12-03: `create-payment` (JWT required; records a pending payment attempt for the caller's own order and changes nothing else), `security-test` (JWT and admin required; refuses to run in production), `process-order-notifications` (needs `CRON_SECRET`; its outbox table and claim function do not exist in production, so it can do nothing). `payment-webhook` was the dangerous one (S-13). | **Owner:** delete all four in Edge Functions once S-13 is deployed.                                                          |
| A-09 | Medium   | Development-only dependency advisories: `cross-spawn` (critical), `ws` (high), `vitest` family (moderate). Nothing shipped to browsers is affected: `npm audit --omit=dev` reports 0.                                                                                                                                                                                                                                                                                                                                | Run `npm audit fix` (it failed in the audit environment with an npm internal error) or bump `vitest` to the patched release. |
| A-10 | Low      | Dependency review job fails: Dependency graph is off for the repository.                                                                                                                                                                                                                                                                                                                                                                                                                                             | **Owner:** Settings → Code security → Dependency graph.                                                                      |
| A-11 | Low      | `handle-unsubscribe` has no rate limit (it is gated by a random token).                                                                                                                                                                                                                                                                                                                                                                                                                                              | Accepted.                                                                                                                    |
| A-12 | Medium   | Scheduled email jobs are deliberately failing until Vault secrets are set (see [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md#3-scheduled-jobs)).                                                                                                                                                                                                                                                                                                                                                                       | **Owner:** decide when back-in-stock and abandoned-cart emails should start.                                                 |

## Controls in place

- **Row level security** on every table. Customers see their own orders, addresses, carts and profile; admins see everything; anonymous visitors see the catalogue and product reviews.
- **Server-side checkout:** prices, stock, discounts and shipping are computed in `place_order` from database values; each line is capped at 10; stock rows are locked; an idempotency key makes retries return the original order. The concurrency test proves 20 parallel orders for 5 items sell exactly 5, and 10 parallel submits of one cart create one order.
- **Function privileges:** service-only functions cannot be called through the public API; a CI test enforces the allowlist.
- **Edge Functions:** input validation and sanitising (`_shared/validation.ts`), per-IP or per-user rate limits, CORS limited to the store's origins, admin checks on admin endpoints, secrets only in Supabase.
- **Frontend:** strict security headers from `vercel.json` (Content-Security-Policy with a report endpoint, HSTS, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `nosniff`); analytics load only after cookie consent; no secrets in `VITE_` variables.
- **Pipeline:** gitleaks on every push, CodeQL, `npm audit --omit=dev --audit-level=high`, migrations rebuilt from scratch and tested on every pull request.

## How to re-check

```sql
-- SECURITY DEFINER functions the public API can call (expect only the two in A-03)
select p.proname from pg_proc p
where p.pronamespace = 'public'::regnamespace and p.prosecdef
  and has_function_privilege('anon', p.oid, 'EXECUTE');
```

Then Dashboard → Advisors → Security and compare with the table above.
