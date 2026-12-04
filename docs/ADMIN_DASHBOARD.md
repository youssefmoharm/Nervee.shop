# NERVE Admin Control Center

The admin control center at `/admin` is where NERVE staff run the store: orders, returns and refunds, products and stock, customers, promotions, storefront content, support, finance and analytics. Every number it shows comes from database records. Every action it offers changes real data through the database.

This document covers how the dashboard is built, what it needs from the database, how each metric is calculated, how to set it up and test it, and what it cannot do yet.

## Contents

1. [Architecture](#1-architecture)
2. [Database changes (migrations 078–085)](#2-database-changes-migrations-078085)
3. [Roles and permissions](#3-roles-and-permissions)
4. [Pages](#4-pages)
5. [Metric definitions](#5-metric-definitions)
6. [Storefront changes](#6-storefront-changes)
7. [Setup and deployment](#7-setup-and-deployment)
8. [Testing](#8-testing)
9. [Known limitations](#9-known-limitations)

---

## 1. Architecture

**Stack:** React 18, TypeScript, Vite, Tailwind, React Router 7, Recharts and Supabase (Postgres, Auth, Storage, Edge Functions). It is hosted on Vercel.

**Loading.** `src/App.tsx` lazy-loads `src/admin/AdminApp.tsx` for `/admin/*`. Storefront visitors never download admin code. Each admin page is a separate chunk, and the chart library is bundled into its own `admin-charts` chunk (see `vite.config.ts`).

**Access, in three layers:**

1. **`AdminRoute`** (`src/components/auth/AdminRoute.tsx`) handles sign-in. It sends visitors who are not signed in to `/login`. A signed-in user without an `admin_users` row sees an Access Denied screen.
2. **`AdminAccessProvider`** (`src/admin/lib/access.tsx`) calls `admin_my_access()` to load the user's role and permissions. The sidebar, the routes (`Require` in `AdminApp.tsx`) and the buttons hide what the role cannot use. This layer is for convenience only.
3. **The database decides.** RLS policies and every `admin_*` RPC check `admin_has_permission(...)` on the server, and edge functions use the same check through `supabase/functions/_shared/admin.ts`. A request built by hand with a valid session still gets only what the role allows.

**Data access.** All admin reads and writes use the signed-in admin's own session (`src/admin/lib/rpc.ts`). No service-role key exists in frontend code. Errors are mapped to readable messages, for example:

- `PGRST202` and `42883` → "database update pending"
- `42501` → "not available for your role"

**Layout of `src/admin/`:**

| Path                         | Purpose                                                                                                                                                                                                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AdminApp.tsx`               | Providers, access gate and routes. A `PageErrorBoundary` keeps a crash inside one page.                                                                                                                                                                                   |
| `nav.tsx`                    | Sidebar groups and the permission each entry needs.                                                                                                                                                                                                                       |
| `components/`                | `Shell` (sidebar, header, mobile drawer), `GlobalSearch` (Ctrl/⌘ K), `NotificationsBell`, `DateRangeControl`, `ExportMenu`, `KpiCard`, `charts`, `NotesPanel`, `OrderStatusControl`, `StockDialogs` and `ui` (buttons, tables, dialogs, drawers, empty and error states). |
| `lib/api.ts`                 | Typed wrappers for every RPC and table the dashboard uses.                                                                                                                                                                                                                |
| `lib/metrics.ts`             | The single source of every derived business formula (section 5).                                                                                                                                                                                                          |
| `lib/dates.tsx`              | Report ranges, comparison periods and time-zone handling, shared through the URL and per tab.                                                                                                                                                                             |
| `lib/export.ts`              | CSV (formula-injection safe), XLSX (no dependency) and print/PDF exports. Each export is recorded in the audit log.                                                                                                                                                       |
| `lib/productForm.ts`         | Product editor draft model, validation and the payload for `admin_save_product`.                                                                                                                                                                                          |
| `lib/theme.tsx`, `theme.css` | Light, dark and system themes, scoped to `.nv-admin` so the storefront styles are untouched.                                                                                                                                                                              |
| `pages/`                     | One file per screen (section 4).                                                                                                                                                                                                                                          |

The old admin (`src/pages/Admin/*`, `src/components/Admin/*`, `AdminContext`, `adminService`) was removed and replaced, not duplicated. `chart.js` and `react-chartjs-2` were dropped; Recharts is the only chart library.

## 2. Database changes (migrations 078–085)

All migrations are idempotent and contain only additions or replacements. Nothing deletes business data. They run after the storefront migrations 069–074 that are already in production (free-text sizes, per-size product photos, chat fixes, foreign-key indexes).

| Migration                              | What it adds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `077_admin_rbac.sql`                   | Roles, permissions and the role–permission matrix. Adds `admin_has_permission()` and `admin_my_access()`, rewrites every admin RLS policy as a permission check, and makes the audit log append-only (no one can edit or delete entries). Existing `admin` users become `store_manager`; existing `super_admin` users stay as they are. Removes signed-in access to the legacy `get_*` analytics RPCs.                                                                                                                                   |
| `078_catalog_and_inventory_ledger.sql` | **Products:** status (draft, active, archived), SKU, SEO fields, tags, weight, an ordered gallery with alt text, and unit costs (finance only). **Stock:** an `inventory_movements` ledger in which every stock change records who, why, before and after. **Sizes** are free text, as in migration 069 (letter sizes, 30, 32 …), and `size_sort_key` orders them for display. **RPCs:** `admin_save_product`, bulk product actions, `admin_product_list`, `admin_inventory_overview`, and single, bulk and threshold stock adjustments. |
| `079_orders_payments_refunds.sql`      | **Order costs:** each order line keeps its unit cost at sale time. **Payments:** cash-on-delivery payments are recorded when delivery is confirmed. **Refunds:** a lifecycle of pending, processing, completed and failed; "completed" requires a reference. **Returns:** `resolve_return_request`. **Discounts:** product and category restrictions, with `validate_cart_discount` and `place_order` sharing one calculation. **Also:** internal notes, `admin_order_detail` and `admin_order_queue_counts`.                            |
| `080_admin_notifications.sql`          | Notifications raised by database triggers and scheduled checks (new orders, payments, returns, refunds, low stock, support, email and job failures). Each admin can mute categories.                                                                                                                                                                                                                                                                                                                                                     |
| `081_content_expenses_segments.sql`    | **Storefront content:** `site_content` with drafts and version history; publishing needs `content.publish`, and script content is refused. **Finance and customers:** `operating_expenses`, `customer_segments`. **Storage:** permission-based write policies on the image buckets, and a new `content-images` bucket. Size and type limits apply to `collection-images` and `content-images` only: `product-images` keeps its settings because the owner also uploads phone photos there directly.                                      |
| `082_storefront_events.sql`            | First-party, consent-gated storefront events for the conversion funnel. Stores no IP address, user agent or email, and deletes events after 400 days.                                                                                                                                                                                                                                                                                                                                                                                    |
| `083_admin_analytics.sql`              | Analytics, finance, customer, search, activity-feed and system-health RPCs. Each checks permissions and returns raw sums.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `084_support_workflow.sql`             | Support ticket status, priority, assignment and staff replies, all permission-checked and audited.                                                                                                                                                                                                                                                                                                                                                                                                                                       |

**Edge functions changed:**

- `update-order-status` now requires `orders.write` (`orders.refund` to mark an order refunded) and no longer re-emails the customer when the status is unchanged.
- `log-admin-activity`, `process-abandoned-carts`, `process-restock`, `send-back-in-stock` and `send-email` use the shared permission check.

**Database tests.** The SQL tests live in `supabase/tests/database/`. Three are new: `admin_rbac.sql`, `admin_commerce_flows.sql` and `admin_ops_signals.sql`. `function_privileges.sql` contains the allowlist of every SECURITY DEFINER function and who may execute it.

## 3. Roles and permissions

Super Admin implicitly holds every permission. The other built-in roles start with the matrix below; a Super Admin can change it, or create custom roles, under **Team & roles**. Built-in roles cannot be renamed or deleted, the `super_admin` role cannot be edited, and the last Super Admin cannot be demoted or removed.

| Permission                       | Store Manager | Inventory Mgr | Order Mgr | Marketing Mgr | Analyst |
| -------------------------------- | :-----------: | :-----------: | :-------: | :-----------: | :-----: |
| dashboard.view                   |       ✓       |       ✓       |     ✓     |       ✓       |    ✓    |
| analytics.view                   |       ✓       |               |           |       ✓       |    ✓    |
| finance.view                     |       ✓       |               |           |               |    ✓    |
| finance.write                    |       ✓       |               |           |               |         |
| products.view                    |       ✓       |       ✓       |     ✓     |       ✓       |    ✓    |
| products.write                   |       ✓       |               |           |               |         |
| inventory.view                   |       ✓       |       ✓       |     ✓     |               |    ✓    |
| inventory.write                  |       ✓       |       ✓       |           |               |         |
| orders.view                      |       ✓       |               |     ✓     |               |         |
| orders.write                     |       ✓       |               |     ✓     |               |         |
| orders.refund                    |       ✓       |               |           |               |         |
| returns.view / returns.write     |       ✓       |               |     ✓     |               |         |
| customers.view                   |       ✓       |               |     ✓     |       ✓       |         |
| customers.write                  |       ✓       |               |           |       ✓       |         |
| marketing.view / marketing.write |       ✓       |               |           |       ✓       |         |
| content.write / content.publish  |       ✓       |               |           |       ✓       |         |
| support.view / support.write     |       ✓       |               |     ✓     |               |         |
| reports.export                   |       ✓       |       ✓       |     ✓     |       ✓       |    ✓    |
| audit.view                       |       ✓       |               |           |               |         |
| system.view                      |       ✓       |               |           |               |         |
| team.manage                      |               |               |           |               |         |

Revenue figures are hidden from roles without `analytics.view` or `finance.view`. Unit costs and margins need `finance.view`, and editing costs needs `finance.write`. The database enforces both.

## 4. Pages

| Page               | Route                                               | What it does                                                                                                                                                                                             |
| ------------------ | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard          | `/admin`                                            | KPI cards with period-over-period comparison, "needs attention" counts, revenue chart, best sellers, revenue breakdown, recent orders, order-status strip and activity feed.                             |
| Analytics          | `/admin/analytics`                                  | Five tabs: sales, customers, products, conversion and geography. Each has its own breakdowns and exports.                                                                                                |
| Finance            | `/admin/finance`                                    | Profit and loss, cost coverage (with backfill of historical costs), and operating expenses (create, edit, delete).                                                                                       |
| Reports            | `/admin/reports`                                    | Ten reports, each exportable as CSV, XLSX or PDF.                                                                                                                                                        |
| Orders             | `/admin/orders`, `/admin/orders/:id`                | Server-side search, filters and queues; status changes through the edge function; timeline, payments, refunds (create, verify, fail), returns and internal notes.                                        |
| Returns & refunds  | `/admin/returns`                                    | Approve, reject and complete returns. Refunds are verified with a provider or transfer reference.                                                                                                        |
| Products           | `/admin/products`, `/new`, `/:id`, `/:id/analytics` | List with bulk actions, and a full editor (colours with images, gallery with alt text, sizes with opening stock, SEO, cost and margin, archive and delete). Per-product analytics.                       |
| Inventory          | `/admin/inventory`                                  | Stock by size, single and bulk adjustments, low-stock thresholds, and movement history from the ledger.                                                                                                  |
| Customers          | `/admin/customers`, `/:key`                         | Segments, a searchable list, and a profile with orders, favourite categories, returns, support history and notes.                                                                                        |
| Promotions         | `/admin/promotions`                                 | Discount codes with performance, scheduling, usage limits, product and category restrictions, and pause or delete.                                                                                       |
| Newsletter         | `/admin/newsletter`                                 | Subscribers, unsubscribe or resubscribe, and export.                                                                                                                                                     |
| Storefront content | `/admin/content`                                    | Edits the announcement bar, home hero, promo banner, home sections, footer, contact details, social links and FAQ. Changes are saved as drafts, published, and can be rolled back to an earlier version. |
| Support            | `/admin/support`                                    | Tickets (status, priority, assignee, replies, notes) and contact messages.                                                                                                                               |
| Notifications      | `/admin/notifications`                              | Inbox and per-category preferences.                                                                                                                                                                      |
| Team & roles       | `/admin/team`                                       | Members, roles and the permission matrix.                                                                                                                                                                |
| Audit log          | `/admin/audit`                                      | Read-only history of admin changes, exports and sign-ins.                                                                                                                                                |
| System health      | `/admin/system`                                     | Email delivery, scheduled jobs, stale orders, consistency between stock records and the movement ledger, and tracking status.                                                                            |

Destructive or irreversible actions always ask for confirmation first. Examples: cancelling an order, confirming a cash-on-delivery delivery, deleting a product (you must type `DELETE`), removing a team member, deleting an expense or discount, and unsubscribing someone.

## 5. Metric definitions

All formulas live in `src/admin/lib/metrics.ts`. The database returns raw sums for a period, and the dashboard, the exports and this document all use the same definitions.

| Metric                    | Definition                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gross sales               | Order subtotals (product sales before discounts and refunds) of non-cancelled orders placed in the period.                                                     |
| Discounts                 | Discount amounts on those orders.                                                                                                                              |
| Refunds                   | Refunds with status **completed**, counted in the period they were verified. Pending refunds are never counted.                                                |
| Net sales                 | Gross sales − Discounts − Refunds                                                                                                                              |
| Total revenue             | What customers were charged: Σ order totals (gross sales − discounts + shipping), non-cancelled orders.                                                        |
| Net revenue               | Total revenue − Refunds                                                                                                                                        |
| COGS                      | Σ (quantity × recorded unit cost) for order lines that have a cost. Lines without a cost add nothing and are reported as uncovered. Costs are never estimated. |
| Gross profit              | Net sales − COGS, shown only with the cost-coverage figure.                                                                                                    |
| Net profit                | Gross profit + Shipping charged − Operating expenses (as entered on the Finance page).                                                                         |
| Gross margin / net margin | Gross profit ÷ Net sales; Net profit ÷ (Net sales + Shipping)                                                                                                  |
| AOV                       | Total revenue ÷ Orders                                                                                                                                         |
| Conversion rate           | Sessions with a purchase ÷ tracked sessions (first-party events, consent-gated).                                                                               |
| Cancellation rate         | Cancelled ÷ Orders placed                                                                                                                                      |
| Refund rate               | Refunds ÷ Gross sales                                                                                                                                          |
| Returning customers       | Customers in the period − New customers (first order in the period).                                                                                           |
| Change vs. comparison     | (Current − Previous) ÷ \|Previous\|. When the previous value is 0, the dashboard shows "new" instead of a percentage.                                          |

**Payment status:** recorded payments determine whether an order is paid. Admins cannot mark an order as paid. A cash-on-delivery payment is recorded only when an admin confirms the courier delivered and collected the cash; online payments come from the payment provider.

**Date ranges:** "Last N days" includes today. "This month" and "this year" are compared with the same elapsed part of the previous month or year. Ranges use the admin's browser time zone.

## 6. Storefront changes

- **Published content.** The storefront reads published `site_content` (`src/lib/siteContent.ts`, `useSiteContent`). Each key falls back to today's built-in copy when nothing is published or the request fails. Content renders as plain text, and links must be site paths or `https://` URLs (`safeLink`).
- **Responsive banner photos.** Each hero slide and the promo banner take a desktop photo (`image`, landscape, best 16:9 at 1920 px or wider) and a mobile photo (`mobile_image`, portrait, best 9:16 at 1080 px or wider), plus an `image_position` focus point. Phones and upright tablets (`MOBILE_MEDIA` in `src/components/ui/ResponsiveImage.tsx`) get the mobile photo, wider screens the desktop one; only that file is downloaded. Either photo stands in for a missing one. `ResponsiveImage` never stretches a photo: when its shape is within about 15% of the frame it fills it, otherwise it is shown whole over a blurred copy of itself. The admin shows each photo's size and shape, warns when it does not suit its screens, and previews every slide at phone and laptop proportions. Photos upload to the `content-images` bucket and are resized to WebP by Vercel Image Optimization (`images` in `vercel.json`). No database change: the fields live in the `site_content` JSON, and the built-in slider photos are the mobile versions until desktop photos are uploaded.
  - The announcement bar sits in the header, with a spacer so the page does not shift under it.
  - The hero slides, promo banner, home-section toggles, footer tagline, social icons, contact details and extra FAQ entries are all editable from the admin.
- **Gallery alt text** comes from `products.image_alts`. A product with an empty gallery falls back to its colour images.
- **Restricted discount codes** are validated against the cart lines (`validate_cart_discount`). The storefront revalidates them when the cart changes, and falls back to the old validator if migration 080 has not been applied. `place_order` re-prices the order either way.
- **First-party events** (`src/lib/firstPartyEvents.ts`) are sent only after the visitor accepts analytics cookies: page views, product views, add-to-cart, begin checkout and purchase. The privacy page's cookie section describes them.

## 7. Setup and deployment

1. **Apply the migrations** in order, 078 through 085, to the Supabase project (`supabase db push`, or the SQL editor). Apply them to a branch or staging project first. They require `pg_cron` for the scheduled checks; without it they still apply and skip scheduling with a notice.
2. **Check that someone is a Super Admin.** Migration 078 converts every legacy `admin` user to `store_manager`, which cannot manage the team. If no `super_admin` row exists, promote the owner once in the SQL editor:
   ```sql
   update admin_users set role = 'super_admin' where user_id = '<owner auth user id>';
   ```
3. **Deploy the changed edge functions:** `update-order-status`, `log-admin-activity`, `process-abandoned-carts`, `process-restock`, `send-back-in-stock` and `send-email`. They depend on `admin_has_permission()`, so deploy them **after** the migrations.
4. **Deploy the frontend** (Vercel). No new environment variables are needed. The CSP now also allows `wss://*.supabase.co`.
5. **Images.** Upload product and content images through the admin, which uses Supabase Storage. The site's CSP only allows images from Supabase Storage and the site itself, so an `https://` image hosted elsewhere will not display.

**Before migrations are applied**, the dashboard detects missing functions and shows "Database update pending" instead of failing. Until migration 078 is applied, every admin has full access, which mirrors the old behaviour, and the database keeps its pre-078 rules. The storefront keeps working on its fallbacks.

## 8. Testing

| Suite                              | Command                                                                          | Result (this branch)                                                                                                                                                            |
| ---------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Type check                         | `npm run typecheck`                                                              | Pass                                                                                                                                                                            |
| Lint                               | `npm run lint`                                                                   | Pass (one pre-existing warning in `tests/e2e/admin-login.spec.ts`)                                                                                                              |
| Unit and component tests           | `npx vitest run`                                                                 | 400/400 pass (41 files, including the storefront tests merged from `main`)                                                                                                      |
| Database tests                     | `supabase/tests/database/*.sql` (pgTAP-style, run against a disposable Postgres) | 19/19 files pass on migrations 001–085, plus a concurrency test for stock adjustments                                                                                           |
| End-to-end, admin (mocked backend) | `npx playwright test tests/e2e/admin-operations.spec.ts`                         | 11/11 pass (Chromium)                                                                                                                                                           |
| End-to-end, full suite             | `npx playwright test --project=chromium`                                         | 22 storefront cart, checkout and confirmation tests fail, and the same 22 fail on the base commit (they need a seeded live backend). The rest pass or skip without credentials. |
| Build                              | `tsc -b && vite build && node scripts/verify-no-placeholders.mjs`                | Pass. The storefront entry preloads no admin code.                                                                                                                              |

**Unit tests** for the admin are in `src/test/admin/`:

- `productForm`: validation, payload, and free-text sizes (30, 32 … load, sort and save).
- `siteContent`: `safeLink`, validation and merge.
- `metrics`: every formula above.
- `dates`: ranges and comparisons.
- `export`: CSV quoting, formula neutralising, XLSX zip and print escaping.
- `rpcAndSeries`: error mapping and series alignment.
- `access`: role loading, the fallback before migration 078, and a check that every sidebar link has a route.

The storefront tests are `src/test/services/discountService.test.ts` and `src/test/lib/firstPartyEvents.test.ts`.

**`admin-operations.spec.ts`** mocks Supabase entirely, so it runs without secrets. It covers:

- the dashboard KPIs from the RPCs
- Access Denied for non-admins
- a role without finance access seeing neither the link nor the page
- order status transitions and the cancel confirmation
- server-side search
- product form validation, plus saving a valid draft
- every sidebar link opening a real page
- the 375 px drawer

To run it locally without real credentials:

```sh
VITE_SUPABASE_URL=https://e2emock.supabase.co VITE_SUPABASE_ANON_KEY=e2e-anon-key \
  npx playwright test tests/e2e/admin-operations.spec.ts --project=chromium
```

`admin-dashboard.spec.ts` and `admin-crud.spec.ts` sign in with `E2E_TEST_ADMIN_EMAIL` and `E2E_TEST_ADMIN_PASSWORD` against a real backend, and skip without them.

## 9. Known limitations

- **Per-size photos are managed in Storage, not in the editor.** The product page shows photos from `product-images/<product id>/<size folder>/` when they exist (migration 074); the editor manages colour photos and the gallery, which are shown otherwise. Upload per-size photos in Supabase Storage.
- **Inventory is tracked per size, not per colour.** That is how `product_inventory` is keyed. Per-colour stock would need a schema change and a storefront change.
- **Conversion data needs consent and has a start date.** The funnel counts only visitors who accepted analytics cookies, starting from the deployment of migration 083. The dashboard shows "tracking since".
- **Customer identity is by email.** Guest orders and accounts are joined on a normalised email. A customer who uses two emails appears as two customers.
- **Cash-on-delivery and manual refunds are "verified" by a recorded reference** (transfer ID, receipt number) entered by an admin with `orders.refund`. There is no automated Paymob refund API integration, so card refunds are made in the Paymob dashboard and then recorded here.
- **There is no tax field.** Prices include 14% VAT and the checkout shows the VAT share, but orders do not store it, so reports do not break out VAT.
- **Low stock is a live snapshot.** The dashboard shows current low and out-of-stock sizes. Historical stock levels can be rebuilt from the movement ledger, but there is no stock-over-time chart.
- **`admin_customer_base` scales with the number of orders.** Customer lists and segments aggregate orders on request. This is fine at the current size; past roughly 100k orders it would want a materialised summary.
- **"Last N days" includes today**, so the most recent day is partial.
- **Images removed from a product or content block stay in Storage.** No automatic clean-up runs, to avoid deleting images still used elsewhere.
- **Costs before migration 080 are unknown.** Older order lines have no recorded unit cost. Finance → cost coverage can fill them with today's product cost; this is labelled as a backfill, never silent.
