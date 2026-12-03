-- Migration 068: internal functions are not callable through the public API.
--   * a SECURITY DEFINER function in public is callable by anon or
--     authenticated only when it is on the allowlist below. Adding a new one
--     means deciding who may call it, then adding it here.
--   * no API role can execute a trigger function, and triggers still fire
--   * the edge functions (service_role) keep the helpers they call
--   * anon calling place_order_with_idempotency through PostgREST is refused
-- Migrations 069/070: the chat conversation helpers (ticket, close, metadata)
-- are for the edge functions only; signed-in users cannot call them.
\set ON_ERROR_STOP 1
BEGIN;

DO $$
DECLARE
  -- Storefront calls these without a session.
  v_anon_ok text[] := ARRAY['validate_discount_code', 'vote_review_helpful'];
  -- Signed-in callers; each one checks auth.uid() or admin_users itself.
  v_auth_ok text[] := ARRAY[
    'validate_discount_code', 'vote_review_helpful', 'verify_review_purchase',
    'merge_guest_cart',
    'active_conversations_for_admin', 'tickets_needing_attention_for_admin',
    'get_ai_context', 'get_best_sellers', 'get_customer_statistics', 'get_daily_sales',
    'get_daily_sales_summary', 'get_dashboard_overview', 'get_inventory_statistics',
    'get_monthly_sales', 'get_order_status_distribution', 'get_order_status_distribution_rpc',
    'get_return_analytics', 'get_revenue_breakdown', 'get_sales_by_category',
    'get_sales_by_location', 'get_top_products',
    'resolve_return_request', 'update_inventory_with_lock'];
  v_role text;
  v_bad text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.proname) INTO v_bad
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
      AND has_function_privilege(v_role, p.oid, 'EXECUTE')
      AND p.proname <> ALL (CASE WHEN v_role = 'anon' THEN v_anon_ok ELSE v_auth_ok END);
    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION 'FAIL: % can execute SECURITY DEFINER functions that are not on the allowlist: %',
        v_role, v_bad;
    END IF;
  END LOOP;

  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.proname) INTO v_bad
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prorettype = 'trigger'::regtype
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE')
         OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: API roles can execute trigger functions: %', v_bad;
  END IF;

  SELECT string_agg(f, ', ') INTO v_bad
  FROM unnest(ARRAY[
    'public.place_order_with_idempotency(uuid, text, text, text, text, text, text, text, text, text, text, text, jsonb, text)',
    'public.find_abandoned_carts_for_email()', 'public.find_back_in_stock_notifications()',
    'public.create_unsubscribe_token(text, text)', 'public.should_send_email(text, text)',
    'public.log_email_send(text, text, text, jsonb, text, text)',
    'public.mark_back_in_stock_notified(uuid)', 'public.mark_cart_abandonment_email_sent(text)',
    'public.mark_cart_abandonment_recovered(text)', 'public.cleanup_expired_idempotency()',
    -- 069/070: the chat edge functions keep the conversation helpers.
    'public.create_ticket_from_chat(uuid, text, text, text, text)',
    'public.close_conversation(uuid)', 'public.update_conversation_metadata(uuid, text, text)']) AS f
  WHERE NOT has_function_privilege('service_role', f, 'EXECUTE');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: service_role lost EXECUTE on: %', v_bad;
  END IF;

  IF (SELECT proconfig FROM pg_proc WHERE oid = 'public.update_conversation_on_message()'::regprocedure)
       IS DISTINCT FROM ARRAY['search_path=public'] THEN
    RAISE EXCEPTION 'FAIL: update_conversation_on_message has a mutable search_path';
  END IF;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('f1000000-0000-0000-0000-00000000000f', 'priv-a@example.test');
-- Re-insert the profile with an old updated_at (an UPDATE would fire the
-- trigger, and now() is fixed for the whole transaction).
DELETE FROM customers WHERE id = 'f1000000-0000-0000-0000-00000000000f';
INSERT INTO customers (id, email, first_name, last_name, updated_at) VALUES
  ('f1000000-0000-0000-0000-00000000000f', 'priv-a@example.test', 'A', 'A', '2000-01-01');
INSERT INTO products (id, slug, name, category, price, description, material, care)
  VALUES ('priv-p', 'priv-p', 'Priv Tee', 'T-Shirts', 300, 'd', 'm', '[]');
INSERT INTO product_inventory (product_id, size, stock_quantity, in_stock) VALUES ('priv-p', 'M', 5, true);

CREATE TEMP TABLE priv_result (check_name text, ok boolean, detail text);
GRANT ALL ON priv_result TO anon, authenticated;

-- anon cannot place an order by calling the RPC directly.
SET LOCAL ROLE anon;
DO $$
BEGIN
  PERFORM public.place_order_with_idempotency(
    NULL, 'priv-anon@example.test', 'X', 'Y', '01000000000', 'a', 'Cairo', 'Cairo', NULL,
    'standard', 'cod', NULL, '[{"product_id":"priv-p","size":"M","color":"Black","quantity":1}]',
    'priv-anon-key-0001');
  INSERT INTO priv_result VALUES ('anon_place_order', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO priv_result VALUES ('anon_place_order', true, SQLERRM);
END $$;
RESET ROLE;

-- A signed-in customer updates their profile: the updated_at trigger fires
-- although authenticated has no EXECUTE on update_updated_at_column().
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"f1000000-0000-0000-0000-00000000000f","role":"authenticated"}', true);
DO $$
DECLARE v_rows int;
BEGIN
  UPDATE customers SET first_name = 'Changed' WHERE id = 'f1000000-0000-0000-0000-00000000000f';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  INSERT INTO priv_result VALUES ('own_profile_update', v_rows = 1, v_rows || ' rows');
END $$;
RESET ROLE;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM priv_result LOOP
    IF NOT r.ok THEN
      RAISE EXCEPTION 'FAIL: % (%)', r.check_name, r.detail;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM priv_result) <> 2 THEN
    RAISE EXCEPTION 'FAIL: expected 2 privilege checks, got %', (SELECT count(*) FROM priv_result);
  END IF;
  IF (SELECT updated_at FROM customers WHERE id = 'f1000000-0000-0000-0000-00000000000f') < '2001-01-01' THEN
    RAISE EXCEPTION 'FAIL: update_updated_at_column did not fire for a signed-in update';
  END IF;
  IF EXISTS (SELECT 1 FROM orders WHERE email = 'priv-anon@example.test') THEN
    RAISE EXCEPTION 'FAIL: anon created an order';
  END IF;
END $$;

ROLLBACK;
\echo 'function_privileges: OK'
