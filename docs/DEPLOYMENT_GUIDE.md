# Deployment Guide

How code reaches www.nerveey.shop, what production needs configured, how to check a release, and how to undo one. Last verified against production on 2026-12-03.

## 1. How a release works

```
pull request ──► CI (must be green) ──► merge to main ──┬─► Vercel builds and serves the frontend
                                                         └─► Supabase GitHub integration:
                                                               new migrations → production database
                                                               changed Edge Functions listed in config.toml → redeployed
```

- Both deploys start on their own about a minute after the merge. Nobody runs a command.
- `main` has no branch protection, so a pull request with failing CI can still be merged, and merging deploys it. Wait for green, or turn on a rule that requires the `build` and `Database migrations + SQL tests` checks (GitHub → Settings → Rules).
- On GitHub the Supabase deploy shows as the **Supabase Preview** check on the merge commit, and the frontend as the **Vercel** status. Both should be green.
- `.github/workflows/deploy.yml` and `.github/workflows/supabase-deploy.yml` are manual fallbacks for when an integration is down. They need secrets that are not set today (`VERCEL_*`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_REF`).
- The Supabase integration applies migrations with the CLI's rules: a file whose version is already recorded in `supabase_migrations.schema_migrations` is skipped. **Never edit a migration that has run; add a new one.**
- It deploys only the Edge Functions that have a `[functions.<name>]` section in `supabase/config.toml`, and only when their code changed. **A new function needs that section, or it never reaches production.** `auth-sign-in` and `auth-sign-up` never had one, so production kept running copies deployed manually on 2026-09-20 until PR #29 stopped the pages calling them ([SECURITY_AUDIT.md](./SECURITY_AUDIT.md) S-14). `log-admin-activity` has none and was never deployed.

### What CI checks on every pull request

| Job                               | Covers                                                                                                                                                                                                                                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `build`                           | typecheck, ESLint, Prettier, Vitest with coverage, production build, sitemap and robots checks, `npm audit --omit=dev --audit-level=high`, Deno type-check and tests. Playwright E2E runs here only when the `E2E_SUPABASE_URL` and `E2E_SUPABASE_ANON_KEY` secrets are set (they are not today) |
| `Database migrations + SQL tests` | builds an empty Postgres from every migration in order, runs `supabase/tests/database/*.sql` and the checkout concurrency test                                                                                                                                                                   |
| `gitleaks`, `CodeQL`              | committed secrets, static analysis                                                                                                                                                                                                                                                               |
| `Lighthouse CI (advisory)`        | performance ≥ 0.7 and accessibility ≥ 0.9 on five pages of the built site                                                                                                                                                                                                                        |
| `preview-e2e`                     | Playwright against a preview deployment; skipped until `PREVIEW_URL` is configured                                                                                                                                                                                                               |
| `review` (dependency review)      | fails until **Dependency graph** is enabled in the repository's security settings                                                                                                                                                                                                                |

## 2. Production configuration

### Vercel (Settings → Environment Variables)

| Variable                 | Value / purpose                                                        |
| ------------------------ | ---------------------------------------------------------------------- |
| `VITE_SUPABASE_URL`      | `https://gfmxvvjqlhrnmidutjwx.supabase.co`                             |
| `VITE_SUPABASE_ANON_KEY` | the project's publishable (anon) key                                   |
| `VITE_APP_URL`           | `https://www.nerveey.shop`                                             |
| `VITE_ENV`               | `production`                                                           |
| `VITE_SUPPORT_EMAIL`     | the support inbox shown on the site                                    |
| optional                 | `VITE_SENTRY_DSN`, `VITE_GA_ID`, `VITE_META_PIXEL_ID`, `VITE_CRISP_ID` |

Every `VITE_` value is public. The **Preview** environment has its own `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, set on 2026-12-03; before that every preview failed, because the sitemap step that runs before the build needs both. They point at the production project, so a preview reads and writes the live database: click through a change on a preview, but don't place orders or create accounts there. The other variables are Production only, so previews report nothing to Sentry or Google Analytics. A staging project ([section 7](#7-a-new-environment-staging)) would give previews their own database.

### Supabase Auth email

Sign-up confirmations and password-reset links are sent by Supabase Auth itself (Authentication → Emails → SMTP Settings), not by the Edge Functions. Until a custom SMTP server is set, Supabase delivers them only to members of the organisation's team: any other address fails with _Email address not authorized_, so customers cannot confirm a new account or reset a password. Set custom SMTP (Resend, already used for order emails, provides SMTP credentials) and then raise the email limit in Authentication → Rate Limits. This audit could not read the setting.

### Edge Function secrets

Set in the Supabase dashboard (Edge Functions → Secrets) or with `supabase secrets set KEY=value --project-ref gfmxvvjqlhrnmidutjwx`. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically.

| Secret                   | Needed for                                                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RESEND_API_KEY`         | every email (order confirmation with the guest tracking link, status updates, back-in-stock, abandoned cart, contact)                                                           |
| `RESEND_FROM_EMAIL`      | sender address on a domain verified in Resend, e.g. `NERVE <orders@nerveey.shop>`                                                                                               |
| `STORE_URL`              | links in emails; `https://www.nerveey.shop`                                                                                                                                     |
| `CRON_SECRET`            | lets the scheduled jobs call their functions (see section 3); 32+ random characters                                                                                             |
| `GOOGLE_GEMINI_API_KEY`  | the support chat (`chat-ai`)                                                                                                                                                    |
| `GEMINI_MODEL`           | optional: the chat's main model; `gemini-3.6-flash` when unset                                                                                                                  |
| `GEMINI_FALLBACK_MODELS` | optional: comma-separated models the chat asks, in order, when Google refuses or fails the main one; `gemini-3.5-flash-lite,gemini-3.8-flash` when unset, `none` turns them off |
| `SENTRY_DSN`             | optional: forwards Edge Function errors to Sentry                                                                                                                               |

Without `RESEND_API_KEY` orders still go through, but nobody gets an email and the failure is only visible in the function logs. Production's `email_logs` table was empty on 2026-12-03, so check this first.

When a shopper asks the support chat for a person, `create-support-ticket` emails the ticket and the chat so far to `SUPPORT_INBOX_EMAIL` (optional; without it, the store's public support address `nerveey.shop58@gmail.com`). The dashboard has no ticket list yet, so this email is how the team hears about a ticket. It needs `RESEND_API_KEY` like every other email.

## 3. Scheduled jobs

Three pg_cron jobs run in the production database (migration 067):

| Job                             | Schedule (UTC)      | Does                                                                                 |
| ------------------------------- | ------------------- | ------------------------------------------------------------------------------------ |
| `send_back_in_stock_hourly`     | every hour at :00   | calls `send-back-in-stock`: emails shoppers who asked to be told when a size returns |
| `process_abandoned_carts_daily` | 10:00 (12:00 Cairo) | calls `process-abandoned-carts`: reminder emails for carts left behind               |
| `cleanup-idempotency`           | every hour at :00   | deletes expired checkout idempotency keys                                            |

The two email jobs call their functions through `private.invoke_edge_function()`, which reads its settings from Vault. Until those exist, each run fails on purpose with _"Cannot call edge function …: Vault secrets project_url and cron_secret are not set"_, visible in `cron.job_run_details`. **Turning them on sends real emails to customers**, so do it when the email content and Resend domain are ready.

To turn them on, run once in the SQL editor:

```sql
select vault.create_secret('https://gfmxvvjqlhrnmidutjwx.supabase.co', 'project_url');
select vault.create_secret('<legacy anon JWT key, from Settings → API>', 'anon_key');
select vault.create_secret('<the same random string as CRON_SECRET>', 'cron_secret');
```

then set the `CRON_SECRET` Edge Function secret to the same random string. `anon_key` is required because `send-back-in-stock` is deployed with `verify_jwt = true`; the functions themselves authorise the call by the `x-cron-secret` header.

Check the next runs:

```sql
select j.jobname, d.status, d.return_message, d.start_time
from cron.job_run_details d join cron.job j using (jobid)
order by d.start_time desc limit 10;

select id, status_code, timed_out, error_msg, created
from net._http_response order by created desc limit 10;
```

## 4. Checking a release

After the **Supabase Preview** and **Vercel** checks are green on the merge commit:

1. **Migrations recorded.** `select version, name from supabase_migrations.schema_migrations order by version desc limit 5;`
2. **Functions match the repo.** Supabase dashboard → Edge Functions: the changed functions show a new version and an updated time. Only functions listed in `supabase/config.toml` are deployed.
3. **Security advisor.** Dashboard → Advisors → Security. Expected findings are listed in [SECURITY_AUDIT.md](./SECURITY_AUDIT.md#accepted-and-open-items); anything new needs a look.
4. **One real order.** Place a cash-on-delivery order on the live site, check the confirmation page and email, then cancel it in Admin → Orders (cancelling restocks it).

To prove the checkout database function works without leaving an order behind, run this in the SQL editor. It places one order and then raises an error on purpose, which rolls everything back; the error message is the result. Only the order-number sequence advances.

```sql
do $$
declare v_pid text; v_size text; r record;
begin
  select product_id, size into v_pid, v_size from public.product_inventory
  where in_stock and stock_quantity >= 2 order by stock_quantity desc limit 1;
  select * into r from public.place_order_with_idempotency(
    null, 'rollback-check@example.test', 'Rollback', 'Check', '01000000000',
    'Rolled-back check, not a real order', 'Cairo', 'Cairo', null, 'standard', 'cod', null,
    jsonb_build_array(jsonb_build_object('product_id', v_pid, 'size', v_size, 'color', '', 'quantity', 1)),
    'rollback-check-' || gen_random_uuid());
  raise exception 'ROLLED BACK: order % total %', r.order_number, r.total;
end $$;
```

## 5. Rolling back

| What               | How                                                                                                                                                                                                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend           | Vercel → Deployments → choose the last good production deployment → **Promote to Production** (Instant Rollback). Takes seconds; no rebuild.                                                                                                                                       |
| Edge Function      | Revert the commit (`git revert`), open a pull request, merge; the integration redeploys the old code of functions listed in `supabase/config.toml`. In an emergency: check out the last good commit and run `supabase functions deploy <name> --project-ref gfmxvvjqlhrnmidutjwx`. |
| Database migration | Forward only. Write a new migration that undoes the change; every migration from 066 on has a _Rollback_ note in its header. Test it with `scripts/db-harness.sh` first.                                                                                                           |
| Whole database     | Last resort: Dashboard → Database → Backups. A restore replaces everything, including orders placed since the backup.                                                                                                                                                              |

Notes for the 2026-12-03 changes:

- **068** only removed permissions. To undo one: `grant execute on function public.<name>(<args>) to anon, authenticated;`
- **067** rescheduled the email jobs; they had never succeeded before it, so there is nothing to return to.
- **066** added a grant, a stock check constraint and view options; the header lists the exact reverse statements, none recommended.
- **063** replaced the checkout functions; the earlier versions did not work in production, so roll forward instead.

## 6. Writing a migration

1. Add `supabase/migrations/NNN_short_name.sql` with the next number. Explain in the header why it exists and how to roll it back.
2. Make it safe to run on production as it is today: guard with `IF EXISTS` / `IF NOT EXISTS`, never assume local-only objects.
3. New `SECURITY DEFINER` function? Decide who may call it, `revoke execute ... from public, anon, authenticated` and grant back only what is needed, then update the allowlist in `supabase/tests/database/function_privileges.sql`. Supabase grants every new function in `public` to `anon` and `authenticated` by default.
4. Add or extend a test in `supabase/tests/database/` and run `scripts/db-harness.sh` (needs `psql` and a local Postgres 15+).
5. For a risky change, rehearse it on a copy: restore a backup to a new project, or build the harness and reproduce the production differences first, then apply.
6. If the CLI cannot reach the database, `node scripts/build-migration-bundle.mjs NNN NNN` prints a single transaction for the SQL editor that applies the migration and records it.

## 7. A new environment (staging)

1. Create a Supabase project and link it: `supabase link --project-ref <ref>`.
2. `supabase db push` applies every migration. `psql -f supabase/seed.sql` loads the sample catalogue; **never run `seed.sql` against production** (it re-creates products deleted in the admin).
3. Create an admin: sign up on the site, then `insert into admin_users (user_id, role) values ('<auth user id>', 'super_admin');` (migration 059 only promotes the production owner's account).
4. Set the Edge Function secrets (section 2) and `supabase functions deploy`.
5. Point a Vercel preview or a second Vercel project at it with that project's URL and anon key.
6. Set `PREVIEW_URL` (and the other variables `preview-gate.yml` reads) in GitHub to turn on the Playwright gate.
