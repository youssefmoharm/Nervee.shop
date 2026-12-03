-- Migration 067: Make the scheduled email jobs work on Supabase (idempotent)
-- Date: 2026-12-02
--
-- WHY: 032 scheduled send_back_in_stock_hourly and
-- process_abandoned_carts_daily with commands that call vault.get_secret().
-- Supabase Vault has no such function (secrets are read from the
-- vault.decrypted_secrets view), so in production every run since 2026-09-24
-- failed with "function vault.get_secret(unknown) does not exist" and no
-- back-in-stock or abandoned-cart email was sent. 032 also hardcoded the
-- production project URL, so a staging or branch database built from these
-- migrations would have called PRODUCTION functions.
--
-- FIX: one helper in a schema the API does not expose reads the project URL,
-- an optional anon key and the cron secret from Vault, then calls the edge
-- function. A missing secret raises a clear error, so the failure stays
-- visible in cron.job_run_details instead of silently doing nothing. Both jobs
-- are rescheduled to use it (cron.schedule updates a job with the same name).
-- The hourly cleanup-idempotency job, created in production outside the
-- migrations, is recorded here so every environment gets it.
--
-- REQUIRED ONCE PER ENVIRONMENT before the email jobs can succeed
-- (Dashboard -> Integrations -> Vault, or SQL as postgres):
--   select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
--   select vault.create_secret('<legacy anon JWT key>',            'anon_key');
--   select vault.create_secret('<random string, 32+ chars>',        'cron_secret');
-- and set the same random string as the CRON_SECRET edge function secret.
-- anon_key is only needed for functions deployed with verify_jwt = true
-- (send-back-in-stock); the functions authorise the cron call by x-cron-secret.
--
-- Rollback: reschedule the jobs with their previous commands (they never
-- succeeded), then DROP FUNCTION private.invoke_edge_function(text, integer).

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;

CREATE OR REPLACE FUNCTION private.invoke_edge_function(
  p_function text,
  p_timeout_ms integer DEFAULT 30000
)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_url     text;
  v_key     text;
  v_secret  text;
  v_headers jsonb;
BEGIN
  IF p_function IS NULL OR p_function !~ '^[a-z0-9-]+$' THEN
    RAISE EXCEPTION 'invalid edge function name: %', p_function;
  END IF;

  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'project_url';
  SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'anon_key';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret';

  IF coalesce(v_url, '') = '' OR coalesce(v_secret, '') = '' THEN
    RAISE EXCEPTION 'Cannot call edge function %: Vault secrets project_url and cron_secret are not set', p_function
      USING HINT = 'See docs/DEPLOYMENT_GUIDE.md, section "Scheduled jobs".';
  END IF;

  v_headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret);
  IF coalesce(v_key, '') <> '' THEN
    v_headers := v_headers || jsonb_build_object('Authorization', 'Bearer ' || v_key, 'apikey', v_key);
  END IF;

  RETURN net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/' || p_function,
    headers := v_headers,
    body := '{}'::jsonb,
    timeout_milliseconds := p_timeout_ms
  );
END;
$$;

REVOKE ALL ON FUNCTION private.invoke_edge_function(text, integer) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RAISE NOTICE 'pg_cron is not installed; scheduled jobs were not defined';
    RETURN;
  END IF;

  PERFORM cron.schedule('send_back_in_stock_hourly', '0 * * * *',
    $job$SELECT private.invoke_edge_function('send-back-in-stock', 30000)$job$);
  PERFORM cron.schedule('process_abandoned_carts_daily', '0 10 * * *',
    $job$SELECT private.invoke_edge_function('process-abandoned-carts', 60000)$job$);
  PERFORM cron.schedule('cleanup-idempotency', '0 * * * *',
    $job$SELECT public.cleanup_expired_idempotency()$job$);
END $$;
