# NERVEE — Initial Technical Assessment (Phase One)

Date: 2026-12-02 · Branch: `claude/project-thread-m5gdi1` · Base: `main` @ `28c7b08`

This is the Phase One discovery report. Every "verified" claim below was
checked by running something (commands are listed); anything not run is marked
**unverified**. The production database, Vercel project and Supabase dashboard
were **not** accessible from this environment, so statements about production
state are inferences and are called out as such.

## 1. Current architecture

| Layer    | What exists (verified in repo)                                                                                                                                                   |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend | React 18 + TypeScript + Vite 8 SPA, Tailwind, React Router 7, Sentry, Chart.js/Recharts (admin). Contexts for cart, wishlist, comparison, auth, admin, i18n (AR/EN).             |
| Hosting  | Vercel (static build, SPA rewrite, `middleware.ts` for SEO meta, `api/csp-report.ts`). Strict CSP + security headers in `vercel.json`.                                           |
| Backend  | Supabase: Postgres with RLS, Auth, Storage (product/collection/avatar/review images), 18 Edge Functions (Deno).                                                                  |
| Checkout | Cash on delivery only. Browser → `create-order` edge function (service role) → `place_order_with_idempotency` → `place_order` SQL function (re-prices from DB, locks inventory). |
| Payments | No online provider is integrated. `payment_attempts` / `refunds` tables and webhook helpers exist (013) but nothing initiates or verifies a card payment.                        |
| Email    | Resend via `_shared/email.ts`; cron jobs (pg_cron + pg_net) for abandoned carts / back-in-stock.                                                                                 |
| CI/CD    | GitHub Actions: CI, CodeQL, secret scan, dependency review, Lighthouse (advisory), live smoke + uptime (scheduled), Vercel deploy and Supabase deploy gated on CI success.       |
| Tests    | 25 Vitest files (272 tests), 22 Playwright specs, 9 SQL test files, Deno tests for shared edge helpers.                                                                          |

## 2. Branch and migration history — the most important finding

- `main` has **no common ancestor** with `fix/checkout-reliability` (51 vs 244
  commits). `main`'s first commit is dated 2026-11-29: its history was rebuilt
  from an older line, so work merged on 2026-11-13 is **not in main**.
- `fix/checkout-reliability` carries migrations `054_checkout_reliability` …
  `061_manual_refund_obligations`. `main` reuses the **same numbers**
  `054`–`061` for completely different files (`054_fix_dashboard_authorization`
  … `062_clean_guest_order_timing_attack`).
- The Supabase CLI tracks migrations by the numeric prefix. Whichever set was
  pushed first is recorded as `054`–`061`; the other set is silently treated as
  "already applied" and never runs. **Which set production has is unknown** and
  must be checked (query in §10).
- `prelaunch-hardening` and `feature/phase1-blockers` are fully contained in
  `main`. The other non-dependabot branches are stale (Sep 2026).
- 11 open PRs, all Dependabot. None were merged or changed by this work.

### Production state (read-only queries, 2026-12-02)

- `schema_migrations`: 001–055 match `main`; **056 = `atomic_return_resolution`
  and 057 = `admin_audit_trigger` come from `fix/checkout-reliability`**.
  Nothing after 057 is applied.
- Live function bodies (md5 of `prosrc`): `place_order` = migration 036 and
  `place_order_with_idempotency` = migration 018, i.e. **the two versions that
  cannot execute. Production checkout is broken**; the last order is dated
  2026-08-30 (3 orders total).
- `main`'s `056_server_side_aggregations` and `057_verify_returns_table_match`
  never ran in production because their version numbers were taken. They are
  renumbered to 064/065, and the two production-only files are added to `main`
  as 056/057 so the repository history equals production's.
- Production 056 revoked direct `UPDATE` on `order_return_requests`, so the
  admin Returns page (direct table update) could not change a return. It now
  calls `resolve_return_request`, which also restocks atomically.
- `admin@nerve.test` does not exist. The UUID from migration 059 belongs to
  `engy@nerve.test`, the only `super_admin`. A `.test` address cannot receive
  password-reset email; move it to a real mailbox with MFA.

## 3. Verified working

- Typecheck, lint (0 errors), production compile (`tsc -b && vite build`).
- 271/272 unit tests passed on `main` before changes (1 real cart bug, below).
- Migrations `001`–`057` apply cleanly, in order, on an empty PostgreSQL 16
  database (new harness, §8).
- RLS on a fresh database (new SQL test `checkout_and_rls.sql`): customers see
  only their own orders/items/profile; cannot change prices, stock, order
  totals or payment status; cannot insert orders; cannot self-promote to admin;
  cannot call `place_order` / `update_order_status`. Anonymous users can read
  the catalogue and availability only. Admins can read all orders and update
  stock.
- Edge functions that perform admin work (`update-order-status`,
  `process-restock`, `send-email`, `send-back-in-stock`,
  `process-abandoned-carts`) check admin membership server-side or require the
  service role / cron secret (code review; not executed).

## 4. Broken (P0 — fixed in this PR unless noted)

| #    | Problem                                                                                                                                                                                                                                                   | Evidence                                                | Status                                                                                                          |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| P0-1 | **`place_order` cannot run.** Migration 036 nests aggregates inside `jsonb_agg(...)`; Postgres rejects it ("aggregate function calls cannot be nested"). Any database whose newest `place_order` is 036 fails **every** checkout.                         | Harness: calling `place_order` errors.                  | Fixed: migration `063` restores the reviewed definition from `fix/checkout-reliability`.                        |
| P0-2 | **`place_order_with_idempotency` (018) cannot run either:** `SELECT order_id … FROM order_idempotency` is ambiguous with the function's own `order_id` output column. It also had a race (two concurrent submits with one key could both pass the check). | Harness error "column reference order_id is ambiguous". | Fixed in `063`: advisory lock per key, permanent key→order binding, key bound to the same customer/email.       |
| P0-3 | **Committed admin backdoor:** migration 059 created `admin@nerve.test` with a hardcoded password as `super_admin`. It also cannot apply on Supabase (`confirmed_at` is a generated column), which blocks every later migration in `supabase db push`.     | Code + harness.                                         | Fixed: 059 now only grants the role to an existing account. **Production check needed** (§10).                  |
| P0-4 | Migration 060 references columns/tables that do not exist (`total_amount`, `sku`, `categories`, `country`), would have `DROP … CASCADE`d the real analytics views, and granted revenue views to `anon`.                                                   | Harness fails at 060.                                   | Fixed: 060 now sets `security_invoker` on the existing views and revokes anon.                                  |
| P0-5 | `lookup_guest_order` (062) calls `digest()` with `search_path = public`; Supabase installs pgcrypto in `extensions`, so guest order lookup errors. 062 also claims `=` is constant-time (it is not).                                                      | Code review + harness.                                  | Fixed in `063` (`search_path = public, extensions`, token ≥ 32 chars required).                                 |
| P0-6 | Admin audit trigger (045) reads `NEW.order_id` on tables without that column, so admin writes to `admin_users` / `product_inventory` raise; 061 then dropped the triggers, removing the audit trail entirely.                                             | Code review.                                            | Fixed in `063`: schema-agnostic trigger recreated on orders, products, inventory, admin_users; covered by test. |
| P0-7 | Random 6-digit order numbers (`NRV-######`) collide (~50% chance by ~1,200 orders), failing the checkout with a unique-violation.                                                                                                                         | Code review.                                            | Fixed in `063`: sequence-backed, collision-checked numbers.                                                     |
| P0-8 | CI on `main` is red (format check, E2E without a backend), so `deploy.yml` / `supabase-deploy.yml` have been **skipped** on every push. Production is being deployed some other way (Vercel Git integration, manual CLI).                                 | GitHub Actions run 46479331995.                         | Fixed: format, E2E gated on staging secrets, new DB job.                                                        |
| P0-9 | `react-router` 7.18.2 has a high-severity advisory (`npm audit --omit=dev --audit-level=high` fails CI).                                                                                                                                                  | `npm audit`.                                            | Fixed: 7.18.7.                                                                                                  |

## 5. Broken (P1)

| #    | Problem                                                                                                                                                                                                                                                                                                | Status                                                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| P1-1 | **Cart quantity doubles** for signed-in customers who reach `/checkout` before their DB cart loads (Comparison → Add to Bag → View Bag/Checkout, or refresh on checkout): `restoreLines` merged the saved checkout session into the DB cart, summing quantities already there.                         | Fixed + tests.                                                       |
| P1-2 | Emptied cart was never mirrored to the checkout session (only non-empty carts were saved), so removed items came back at checkout. Unit test "never overwrites a cart" was failing on main.                                                                                                            | Fixed + tests.                                                       |
| P1-3 | Signed-in cart could exceed the 10-per-line limit (client add and `merge_guest_cart` summed without a cap) → bag showed it, checkout rejected it.                                                                                                                                                      | Fixed (client + `063`).                                              |
| P1-4 | Notification outbox / retry, item returns, refund accounting and operations health from `fix/checkout-reliability` are missing from `main` (edge function `process-order-notifications`, admin Refunds/Notifications pages). Order emails are sent inline in `create-order`; a failure is only logged. | **Open** — needs the production migration list before porting (§10). |
| P1-5 | Playwright E2E has never run against a real backend in CI. The checkout specs place real orders, so they must not use production keys.                                                                                                                                                                 | **Open** — needs a staging Supabase project.                         |

## 6. Incomplete / missing

- Online payments (card / wallet): not implemented. Current flow is COD-only
  and does not pretend otherwise. Requires a provider decision (e.g. Paymob for
  Egypt), sandbox credentials, a verify-by-webhook edge function and HMAC
  validation.
- Per-customer discount limits and product/category-restricted discounts are
  not enforced in `place_order` (only global `usage_limit`, dates, minimum).
- Customer order cancellation, partial refunds and refund records are on the
  unmerged branch only.
- `nerveey.site` is not referenced anywhere in the code; it could not be
  fetched (robots/connection failure). Its relationship to the canonical
  `www.nerveey.shop` is undetermined.

## 7. Security, performance, database, deployment notes (to be expanded)

- Secrets: no service-role key, Resend key or payment secret found in the repo
  or the built bundle (pattern scan). `.env.test` contains only placeholder
  test accounts. `.agents/` (agent scratch notes) is committed although
  `.gitignore` lists it.
- CSP/HSTS/frame-ancestors are set. `img-src` still allows `picsum.photos`.
- DB: indexes exist for the main filters; `order_idempotency` rows expire but
  keys stay bound on `orders.idempotency_key`.
- Deployment: `Dockerfile` pins Node 22 while `.nvmrc` says 20.10 and CI uses
  24 — harmless for Vercel but inconsistent.
- Performance / Lighthouse / accessibility: **not measured yet** (production
  host is blocked from this environment's network; Lighthouse CI job is
  advisory and failed on the last run).

## 8. How this was verified

```bash
npm ci && npm run typecheck && npm run lint && npx prettier --check .
npx vitest --run                                  # 274/274 after changes
VITE_SUPABASE_URL=… VITE_SUPABASE_ANON_KEY=… npx tsc -b && npx vite build
npm audit --omit=dev --audit-level=high           # 0 vulnerabilities after changes
scripts/db-harness.sh                             # all 63 migrations + 10 SQL test files PASS
scripts/test-checkout-concurrency.sh              # 20 parallel checkouts on 5 units -> 5 orders, stock 0;
                                                  # 10 parallel submits, one key -> 1 order
```

The harness (`supabase/tests/harness/supabase_stubs.sql`) stubs only the
Supabase pieces the migrations touch (roles, `auth.uid()/role()/jwt()`,
storage, vault, inert cron/net). Removing migration 063 makes
`checkout_and_rls.sql` fail, confirming the test detects P0-1/P0-2.

## 9. Prioritized plan

**P0 (this PR):** P0-1 … P0-9 above.

**P1 (next PRs, in order):**

1. Reconcile `fix/checkout-reliability` into `main` as forward migrations
   (`064+`): notification outbox + retry worker, return/refund accounting,
   operations health — after confirming production's migration list.
2. Staging Supabase project + seeded test accounts → run the Playwright
   journeys (customer, comparison→cart, admin, security) in CI.
3. Order lifecycle: customer cancellation of `placed` orders, refund records,
   status emails through the outbox, `payment_failed` handling.
4. Discounts: per-customer limits and product/category restrictions,
   server-side.
5. Admin: verify product CRUD, image upload limits, inventory history.

**P2/P3:** SEO/canonical domain, Lighthouse measurement, accessibility pass,
online payments (provider decision), analytics and optional features.

## 10. Needs the owner

1. **Production migration list** (Supabase SQL editor, read-only):
   `select version, name from supabase_migrations.schema_migrations order by version;`
   and `select proname, md5(prosrc) from pg_proc where proname in ('place_order','place_order_with_idempotency','lookup_guest_order');`
2. Does `admin@nerve.test` exist in production Auth? If yes, delete it (or
   rotate its password) and review `admin_users`.
3. Can a real COD test order be placed on www.nerveey.shop today?
4. Canonical domain: is `nerveey.site` meant to redirect to
   `www.nerveey.shop`, or is it unused?
5. Staging Supabase project for E2E (URL + anon key + two test accounts).
6. Online payment provider, if card payments are wanted.
