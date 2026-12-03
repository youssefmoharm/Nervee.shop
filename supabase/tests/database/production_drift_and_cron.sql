-- Migrations 066 + 067: production drift repairs and scheduled jobs.
--   * signed-in customers can read their own orders (admin_users policies no
--     longer raise "permission denied"), admins see every order, nobody sees
--     another user's admin_users row
--   * stock can never go negative; public catalog views use security_invoker
--   * cron jobs call the Vault-backed helper, never vault.get_secret(), and the
--     helper fails loudly when its secrets are missing
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('d1000000-0000-0000-0000-00000000000d', 'drift-a@example.test'),
  ('d2000000-0000-0000-0000-00000000000d', 'drift-b@example.test'),
  ('d3000000-0000-0000-0000-00000000000d', 'drift-admin@example.test');
INSERT INTO customers (id, email, first_name, last_name) VALUES
  ('d1000000-0000-0000-0000-00000000000d', 'drift-a@example.test', 'A', 'A'),
  ('d2000000-0000-0000-0000-00000000000d', 'drift-b@example.test', 'B', 'B')
  ON CONFLICT (id) DO NOTHING;
INSERT INTO admin_users (user_id, role) VALUES ('d3000000-0000-0000-0000-00000000000d', 'admin');
INSERT INTO products (id, slug, name, category, price, description, material, care)
  VALUES ('drift-p', 'drift-p', 'Drift Tee', 'T-Shirts', 300, 'd', 'm', '[]');
INSERT INTO product_inventory (product_id, size, stock_quantity, in_stock) VALUES ('drift-p', 'M', 5, true);

SELECT place_order('d1000000-0000-0000-0000-00000000000d', 'drift-a@example.test', 'A', 'A',
  '01000000000', 'a', 'Cairo', 'Cairo', NULL, 'standard', 'cod', NULL,
  '[{"product_id":"drift-p","size":"M","color":"Black","quantity":1}]');
SELECT place_order('d2000000-0000-0000-0000-00000000000d', 'drift-b@example.test', 'B', 'B',
  '01000000000', 'b', 'Cairo', 'Cairo', NULL, 'standard', 'cod', NULL,
  '[{"product_id":"drift-p","size":"M","color":"Black","quantity":1}]');

CREATE TEMP TABLE drift_seen (who text, orders_visible int, admin_rows int);
GRANT ALL ON drift_seen TO authenticated;

-- Customer A: own order only, no admin rows, and no permission error.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-0000-0000-00000000000d","role":"authenticated"}', true);
INSERT INTO drift_seen SELECT 'customer', (SELECT count(*) FROM orders), (SELECT count(*) FROM admin_users);
-- Admin: every fixture order and exactly their own admin row.
SELECT set_config('request.jwt.claims',
  '{"sub":"d3000000-0000-0000-0000-00000000000d","role":"authenticated"}', true);
INSERT INTO drift_seen
  SELECT 'admin',
         (SELECT count(*) FROM orders WHERE email LIKE 'drift-%@example.test'),
         (SELECT count(*) FROM admin_users);
RESET ROLE;

DO $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM drift_seen WHERE who = 'customer';
  IF r.orders_visible <> 1 THEN
    RAISE EXCEPTION 'FAIL: customer should see exactly their own order, saw %', r.orders_visible;
  END IF;
  IF r.admin_rows <> 0 THEN
    RAISE EXCEPTION 'FAIL: customer can read % admin_users rows', r.admin_rows;
  END IF;
  SELECT * INTO r FROM drift_seen WHERE who = 'admin';
  IF r.orders_visible <> 2 THEN
    RAISE EXCEPTION 'FAIL: admin should see both fixture orders, saw %', r.orders_visible;
  END IF;
  IF r.admin_rows <> 1 THEN
    RAISE EXCEPTION 'FAIL: admin should see only their own admin_users row, saw %', r.admin_rows;
  END IF;
END $$;

-- Stock guard and view options.
DO $$
BEGIN
  BEGIN
    UPDATE product_inventory SET stock_quantity = -1 WHERE product_id = 'drift-p';
    RAISE EXCEPTION 'FAIL: negative stock was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname IN ('product_availability', 'product_review_stats')
      AND NOT coalesce('security_invoker=true' = ANY (c.reloptions), false)
  ) THEN
    RAISE EXCEPTION 'FAIL: a public catalog view is not security_invoker';
  END IF;
END $$;

-- Scheduled jobs.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE command ILIKE '%vault.get_secret%') THEN
    RAISE EXCEPTION 'FAIL: a cron job still calls vault.get_secret(), which Supabase does not provide';
  END IF;
  IF (SELECT command FROM cron.job WHERE jobname = 'send_back_in_stock_hourly')
       IS DISTINCT FROM $c$SELECT private.invoke_edge_function('send-back-in-stock', 30000)$c$
     OR (SELECT command FROM cron.job WHERE jobname = 'process_abandoned_carts_daily')
       IS DISTINCT FROM $c$SELECT private.invoke_edge_function('process-abandoned-carts', 60000)$c$
     OR NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cleanup-idempotency') THEN
    RAISE EXCEPTION 'FAIL: scheduled jobs are not defined as expected';
  END IF;
  IF has_function_privilege('anon', 'private.invoke_edge_function(text, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'private.invoke_edge_function(text, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: API roles can execute private.invoke_edge_function';
  END IF;
END $$;

-- Missing secrets fail loudly; present secrets reach net.http_post.
DO $$
DECLARE v_id bigint;
BEGIN
  DELETE FROM vault.secrets WHERE name IN ('project_url', 'anon_key', 'cron_secret');
  BEGIN
    PERFORM private.invoke_edge_function('send-back-in-stock');
    RAISE EXCEPTION 'FAIL: invoke_edge_function ran without Vault secrets';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Cannot call edge function send-back-in-stock%' THEN
      RAISE;
    END IF;
  END;
  BEGIN
    PERFORM private.invoke_edge_function('../../evil');
    RAISE EXCEPTION 'FAIL: invoke_edge_function accepted a path as a function name';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'invalid edge function name%' THEN
      RAISE;
    END IF;
  END;
  PERFORM vault.create_secret('https://example.supabase.co/', 'project_url');
  PERFORM vault.create_secret('test-cron-secret-0123456789abcdef', 'cron_secret');
  v_id := private.invoke_edge_function('send-back-in-stock');
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'FAIL: invoke_edge_function did not return a request id';
  END IF;
END $$;

ROLLBACK;
\echo 'production_drift_and_cron: OK'
