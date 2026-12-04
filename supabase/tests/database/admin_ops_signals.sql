-- Migrations 080-083: the signals admins act on.
--   * notifications are created by real events, scoped by permission, and
--     honour read state and per-admin preferences
--   * storefront content goes live only through draft -> publish, with an
--     immutable version history and rollback
--   * first-party storefront events reject forged products, prices and orders
--   * customers, segments and global search reflect the order records
\set ON_ERROR_STOP 1
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('c1000000-0000-4000-8000-000000000001', 'sig-manager@example.test'),
  ('c1000000-0000-4000-8000-000000000002', 'sig-orders@example.test'),
  ('c1000000-0000-4000-8000-000000000003', 'sig-marketing@example.test'),
  ('c1000000-0000-4000-8000-000000000004', 'sig-inventory@example.test'),
  ('c1000000-0000-4000-8000-000000000005', 'sig-analyst@example.test');
INSERT INTO admin_users (user_id, role) VALUES
  ('c1000000-0000-4000-8000-000000000001', 'store_manager'),
  ('c1000000-0000-4000-8000-000000000002', 'order_manager'),
  ('c1000000-0000-4000-8000-000000000003', 'marketing_manager'),
  ('c1000000-0000-4000-8000-000000000004', 'inventory_manager'),
  ('c1000000-0000-4000-8000-000000000005', 'analyst');
INSERT INTO products (id, slug, name, category, price, description, material, care)
  VALUES ('sig-p', 'sig-p', 'Signal Tee', 'T-Shirts', 450, 'A fixture tee', 'cotton', '[]');
INSERT INTO product_inventory (product_id, size, stock_quantity, in_stock, low_stock_threshold)
  VALUES ('sig-p', 'M', 6, true, 3);

CREATE TEMP TABLE sig_state (key text PRIMARY KEY, value text);
GRANT ALL ON sig_state TO authenticated, anon;

CREATE FUNCTION pg_temp.as_user(p_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.as_role(p_role text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('role', p_role)::text, true);
$$;

-- Real events: two orders (one later cancelled) and a stock drop.
SELECT pg_temp.as_role('service_role');
DO $$
DECLARE v orders;
BEGIN
  v := place_order(NULL, 'Sig.Buyer@Example.test', 'Sig', 'Buyer', '010 1234 5678', '1 Test St', 'Cairo', 'Cairo',
    NULL, 'standard', 'cod', NULL, '[{"product_id":"sig-p","size":"M","color":"Black","quantity":2}]');
  INSERT INTO sig_state VALUES ('order_1', v.id::text), ('order_1_number', v.order_number);
  v := place_order(NULL, 'sig.buyer@example.test', 'Sig', 'Buyer', '01012345678', '1 Test St', 'Cairo', 'Cairo',
    NULL, 'standard', 'cod', NULL, '[{"product_id":"sig-p","size":"M","color":"Black","quantity":1}]');
  PERFORM update_order_status(v.id, 'cancelled', NULL, NULL, 'duplicate', NULL);
END $$;

-- 1. Notifications ----------------------------------------------------------
DO $$
BEGIN
  IF (SELECT count(*) FROM admin_notifications WHERE category = 'orders' AND entity_type = 'order') <> 2 THEN
    RAISE EXCEPTION 'FAIL: expected one new-order notification per order';
  END IF;
  -- Sales took stock 6 -> 4 -> 3: crossing the threshold (3) alerts once.
  IF (SELECT count(*) FROM admin_notifications WHERE title LIKE 'Low stock: Signal Tee%') <> 1 THEN
    RAISE EXCEPTION 'FAIL: crossing the low-stock threshold did not alert';
  END IF;
END $$;
-- The cancellation restocked to 4. Crossing the threshold again the same day
-- must not alert twice; selling out is its own critical alert.
SELECT pg_temp.as_user('c1000000-0000-4000-8000-000000000004');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM admin_adjust_inventory('sig-p', 'M', 'set', 5, 'correction', NULL);   -- above threshold
  PERFORM admin_adjust_inventory('sig-p', 'M', 'set', 2, 'correction', NULL);   -- crosses it again
  PERFORM admin_adjust_inventory('sig-p', 'M', 'set', 1, 'correction', NULL);   -- already low
  PERFORM admin_adjust_inventory('sig-p', 'M', 'set', 0, 'correction', NULL);   -- sold out
END $$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT count(*) FROM admin_notifications WHERE title LIKE 'Low stock: Signal Tee%') <> 1 THEN
    RAISE EXCEPTION 'FAIL: low-stock alert count is %', (SELECT count(*) FROM admin_notifications WHERE title LIKE 'Low stock: Signal Tee%');
  END IF;
  IF (SELECT count(*) FROM admin_notifications WHERE title LIKE 'Out of stock: Signal Tee%' AND severity = 'critical') <> 1 THEN
    RAISE EXCEPTION 'FAIL: out-of-stock alert missing';
  END IF;
END $$;

-- The order manager sees order alerts; marketing has neither orders.view nor inventory.view.
SELECT pg_temp.as_user('c1000000-0000-4000-8000-000000000002');
SET LOCAL ROLE authenticated;
DO $$
DECLARE r jsonb; n int; u int;
BEGIN
  r := admin_list_notifications(50, NULL, NULL, false);
  IF (SELECT count(*) FROM jsonb_array_elements(r->'items') x WHERE x->>'category' = 'orders') <> 2 THEN
    RAISE EXCEPTION 'FAIL: order manager does not see order alerts: %', r;
  END IF;
  u := (r->>'unread')::int;
  n := admin_mark_notifications_read(ARRAY(SELECT (x->>'id')::uuid FROM jsonb_array_elements(r->'items') x
    WHERE x->>'category' = 'orders' LIMIT 1));
  IF n <> 1 OR (admin_list_notifications(50, NULL, NULL, false)->>'unread')::int <> u - 1 THEN
    RAISE EXCEPTION 'FAIL: marking read did not reduce unread count';
  END IF;
  IF jsonb_array_length(admin_list_notifications(50, NULL, 'orders', true)->'items') <> 1 THEN
    RAISE EXCEPTION 'FAIL: unread filter wrong';
  END IF;
  PERFORM admin_set_notification_preference('orders', false);
  IF jsonb_array_length(admin_list_notifications(50, NULL, 'orders', false)->'items') <> 0 THEN
    RAISE EXCEPTION 'FAIL: muted category still listed';
  END IF;
  BEGIN
    INSERT INTO admin_notifications (category, title, required_permission) VALUES ('system', 'forged', 'dashboard.view');
    RAISE EXCEPTION 'FAIL: admin forged a notification';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

SELECT pg_temp.as_user('c1000000-0000-4000-8000-000000000003');
DO $$
DECLARE r jsonb;
BEGIN
  r := admin_list_notifications(50, NULL, NULL, false);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'items') x WHERE x->>'category' IN ('orders', 'inventory')) THEN
    RAISE EXCEPTION 'FAIL: marketing manager sees order/inventory alerts';
  END IF;
  IF EXISTS (SELECT 1 FROM admin_notifications) THEN
    RAISE EXCEPTION 'FAIL: notification table readable without permission';
  END IF;
END $$;
RESET ROLE;

-- 2. Content: draft -> publish -> version -> rollback ------------------------
SELECT pg_temp.as_user('c1000000-0000-4000-8000-000000000003');
SET LOCAL ROLE authenticated;
DO $$
DECLARE v site_content;
BEGIN
  BEGIN
    PERFORM admin_save_content_draft('announcement_bar', '{"text":"<script>alert(1)</script>"}');
    RAISE EXCEPTION 'FAIL: script content saved';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM admin_save_content_draft('announcement_bar', '{"link":"javascript:alert(1)"}');
    RAISE EXCEPTION 'FAIL: javascript: URL saved';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
  PERFORM admin_save_content_draft('announcement_bar', '{"enabled":true,"text":"Free shipping this week"}');
END $$;
RESET ROLE;

SELECT pg_temp.as_role('anon');
SET LOCAL ROLE anon;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM site_content WHERE key = 'announcement_bar') THEN
    RAISE EXCEPTION 'FAIL: draft content is live before publishing';
  END IF;
  BEGIN
    PERFORM 1 FROM site_content_drafts;
    RAISE EXCEPTION 'FAIL: shoppers can read drafts';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

SELECT pg_temp.as_user('c1000000-0000-4000-8000-000000000005');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM admin_publish_content('announcement_bar');
  RAISE EXCEPTION 'FAIL: analyst published content';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;

SELECT pg_temp.as_user('c1000000-0000-4000-8000-000000000003');
SET LOCAL ROLE authenticated;
DO $$
DECLARE v site_content;
BEGIN
  v := admin_publish_content('announcement_bar');
  IF v.version <> 1 OR v.content->>'text' <> 'Free shipping this week' THEN
    RAISE EXCEPTION 'FAIL: first publish wrong: %', row_to_json(v);
  END IF;
  PERFORM admin_save_content_draft('announcement_bar', '{"enabled":true,"text":"New drop Friday"}');
  v := admin_publish_content('announcement_bar');
  IF v.version <> 2 THEN RAISE EXCEPTION 'FAIL: second publish is version %', v.version; END IF;
  v := admin_restore_content_version('announcement_bar', 1);
  IF v.version <> 3 OR v.content->>'text' <> 'Free shipping this week' THEN
    RAISE EXCEPTION 'FAIL: rollback did not republish version 1: %', row_to_json(v);
  END IF;
  IF (SELECT count(*) FROM site_content_versions WHERE key = 'announcement_bar') <> 3 THEN
    RAISE EXCEPTION 'FAIL: version history incomplete';
  END IF;
  IF EXISTS (SELECT 1 FROM site_content_drafts WHERE key = 'announcement_bar') THEN
    RAISE EXCEPTION 'FAIL: draft kept after publishing';
  END IF;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF (SELECT count(*) FROM admin_activity_log WHERE action = 'content.published' AND resource_id = 'announcement_bar'
      AND user_email = 'sig-marketing@example.test') <> 3 THEN
    RAISE EXCEPTION 'FAIL: content publishes not audited';
  END IF;
  BEGIN
    UPDATE site_content_versions SET content = '{}' WHERE key = 'announcement_bar';
    RAISE EXCEPTION 'FAIL: published version edited';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

SELECT pg_temp.as_role('anon');
SET LOCAL ROLE anon;
DO $$
BEGIN
  IF (SELECT content->>'text' FROM site_content WHERE key = 'announcement_bar') <> 'Free shipping this week' THEN
    RAISE EXCEPTION 'FAIL: storefront does not see the published content';
  END IF;
END $$;

-- 3. Storefront events -------------------------------------------------------
DO $$
DECLARE
  v_session text := '0d9f6f0e-1111-4c4c-9a9a-000000000001';
  v_order text := (SELECT value FROM sig_state WHERE key = 'order_1');
  n int;
BEGIN
  n := track_storefront_events(jsonb_build_array(
    jsonb_build_object('type', 'page_view', 'session_id', v_session, 'path', '/shop?utm_source=ig#top', 'device', 'mobile',
      'utm_source', 'Instagram', 'email', 'leak@example.test'),
    jsonb_build_object('type', 'product_view', 'session_id', v_session, 'product_id', 'sig-p'),
    jsonb_build_object('type', 'product_view', 'session_id', v_session, 'product_id', 'no-such-product'),
    jsonb_build_object('type', 'add_to_cart', 'session_id', v_session, 'product_id', 'sig-p', 'quantity', '2', 'value', 1),
    jsonb_build_object('type', 'begin_checkout', 'session_id', v_session),
    jsonb_build_object('type', 'purchase', 'session_id', v_session, 'order_id', v_order),
    jsonb_build_object('type', 'purchase', 'session_id', v_session, 'order_id', gen_random_uuid()),
    jsonb_build_object('type', 'refund', 'session_id', v_session),
    jsonb_build_object('type', 'page_view', 'session_id', 'not-a-uuid')));
  IF n <> 5 THEN RAISE EXCEPTION 'FAIL: expected 5 accepted events, got %', n; END IF;
  -- A replayed purchase is ignored.
  n := track_storefront_events(jsonb_build_array(
    jsonb_build_object('type', 'purchase', 'session_id', v_session, 'order_id', v_order)));
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: duplicate purchase accepted'; END IF;
  BEGIN
    PERFORM track_storefront_events((SELECT jsonb_agg(jsonb_build_object('type', 'page_view', 'session_id', v_session))
      FROM generate_series(1, 21)));
    RAISE EXCEPTION 'FAIL: oversized batch accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
  BEGIN
    SELECT count(*) INTO n FROM storefront_events;
    RAISE EXCEPTION 'FAIL: shoppers can read events';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF (SELECT value FROM storefront_events WHERE event_type = 'add_to_cart') <> 900
     OR (SELECT quantity FROM storefront_events WHERE event_type = 'add_to_cart') <> 2 THEN
    RAISE EXCEPTION 'FAIL: cart value not priced server-side';
  END IF;
  IF (SELECT path FROM storefront_events WHERE event_type = 'page_view') <> '/shop'
     OR (SELECT utm_source FROM storefront_events WHERE event_type = 'page_view') <> 'instagram' THEN
    RAISE EXCEPTION 'FAIL: path/utm not normalised';
  END IF;
  IF (SELECT value FROM storefront_events WHERE event_type = 'purchase')
     <> (SELECT total FROM orders WHERE id = (SELECT value FROM sig_state WHERE key = 'order_1')::uuid) THEN
    RAISE EXCEPTION 'FAIL: purchase value not taken from the order';
  END IF;
  IF EXISTS (SELECT 1 FROM storefront_events WHERE to_jsonb(storefront_events)::text LIKE '%leak@example.test%') THEN
    RAISE EXCEPTION 'FAIL: personal data stored with an event';
  END IF;
END $$;

-- 4. Analytics, customers, segments and search read the records ------------
SELECT pg_temp.as_user('c1000000-0000-4000-8000-000000000001');
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  f jsonb;
  c jsonb;
  s jsonb;
  v_cancelled uuid := (SELECT id FROM customer_segments WHERE name = 'Customers with cancelled orders');
  v_number text := (SELECT value FROM sig_state WHERE key = 'order_1_number');
BEGIN
  f := admin_conversion_funnel(now() - interval '1 day', now() + interval '1 hour');
  IF (f->>'sessions')::int <> 1 OR (f->>'product_view_sessions')::int <> 1 OR (f->>'add_to_cart_sessions')::int <> 1
     OR (f->>'checkout_sessions')::int <> 1 OR (f->>'purchase_sessions')::int <> 1 THEN
    RAISE EXCEPTION 'FAIL: funnel wrong: %', f;
  END IF;

  -- One person across both orders (email matched case-insensitively).
  c := admin_customer_list('sig.buyer', NULL, 'last_order_desc', 25, 0);
  IF (c->>'total')::int <> 1 OR (c->'rows'->0->>'orders')::int <> 1 OR (c->'rows'->0->>'cancelled_orders')::int <> 1
     OR (c->'rows'->0->>'lifecycle') <> 'new' THEN
    RAISE EXCEPTION 'FAIL: customer list wrong: %', c;
  END IF;
  IF (admin_customer_list('1234 5678', NULL, NULL, 25, 0)->>'total')::int <> 1 THEN
    RAISE EXCEPTION 'FAIL: phone search does not ignore formatting';
  END IF;
  IF (admin_customer_list(NULL, v_cancelled, NULL, 25, 0)->>'total')::int <> 1 THEN
    RAISE EXCEPTION 'FAIL: cancelled-orders segment wrong';
  END IF;
  s := admin_segment_summary();
  IF (SELECT (x->>'customers')::int FROM jsonb_array_elements(s) x WHERE x->>'name' = 'New customers') <> 1
     OR (SELECT (x->>'customers')::int FROM jsonb_array_elements(s) x WHERE x->>'name' = 'Returning customers') <> 0 THEN
    RAISE EXCEPTION 'FAIL: segment summary wrong: %', s;
  END IF;

  s := admin_global_search(v_number);
  IF jsonb_array_length(s->'orders') <> 1 THEN RAISE EXCEPTION 'FAIL: order number search: %', s; END IF;
  s := admin_global_search('Signal');
  IF jsonb_array_length(s->'products') <> 1 THEN RAISE EXCEPTION 'FAIL: product search: %', s; END IF;
  s := admin_global_search('%');
  IF jsonb_array_length(s->'products') <> 0 THEN RAISE EXCEPTION 'FAIL: LIKE wildcard not escaped'; END IF;

  s := admin_system_health();
  IF (s->'inventory'->>'ledger_mismatches')::int <> 0 THEN
    RAISE EXCEPTION 'FAIL: ledger disagrees with stock: %', s->'inventory';
  END IF;
  IF (s->'tracking'->>'events_24h')::int <> 5 THEN
    RAISE EXCEPTION 'FAIL: system health tracking count wrong';
  END IF;
END $$;

-- Search respects permissions: the analyst gets products but no orders or customers.
SELECT pg_temp.as_user('c1000000-0000-4000-8000-000000000005');
DO $$
DECLARE s jsonb := admin_global_search('sig');
BEGIN
  IF jsonb_array_length(s->'orders') <> 0 OR jsonb_array_length(s->'customers') <> 0 THEN
    RAISE EXCEPTION 'FAIL: analyst search exposed orders/customers: %', s;
  END IF;
  IF jsonb_array_length(s->'products') <> 1 THEN
    RAISE EXCEPTION 'FAIL: analyst cannot search products';
  END IF;
  BEGIN
    PERFORM admin_customer_list(NULL, NULL, NULL, 25, 0);
    RAISE EXCEPTION 'FAIL: analyst listed customers';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM admin_log_export('overview', 'csv', 12, '{"range":"last_30_days"}');
  BEGIN
    PERFORM admin_log_export('overview', 'exe', 12, NULL);
    RAISE EXCEPTION 'FAIL: unknown export format accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM admin_activity_log WHERE action = 'export.generated'
                 AND user_email = 'sig-analyst@example.test' AND metadata->>'format' = 'csv') THEN
    RAISE EXCEPTION 'FAIL: export not audited';
  END IF;
END $$;

-- 5. Support workflow (migration 084) -----------------------------------------
INSERT INTO support_tickets (id, ticket_number, email, customer_name, subject, description, category)
VALUES ('c2000000-0000-4000-8000-000000000001', 'SIG-T-1', 'sig.buyer@example.test', 'Sig', 'Where is my order?',
  'It has been a week', 'normal');
SELECT pg_temp.as_user('c1000000-0000-4000-8000-000000000005');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM admin_reply_support_ticket('c2000000-0000-4000-8000-000000000001', 'Hello there');
  RAISE EXCEPTION 'FAIL: analyst replied to a ticket';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.as_user('c1000000-0000-4000-8000-000000000002');
DO $$
DECLARE t support_tickets;
BEGIN
  PERFORM admin_reply_support_ticket('c2000000-0000-4000-8000-000000000001', 'It ships tomorrow.');
  SELECT * INTO t FROM support_tickets WHERE id = 'c2000000-0000-4000-8000-000000000001';
  IF t.status <> 'waiting_customer' OR t.first_response_at IS NULL THEN
    RAISE EXCEPTION 'FAIL: reply did not update the ticket: %', row_to_json(t);
  END IF;
  t := admin_update_support_ticket(t.id, 'resolved', 'low', 'sig-orders@example.test');
  IF t.resolved_at IS NULL OR t.priority <> 'low' THEN RAISE EXCEPTION 'FAIL: ticket not resolved'; END IF;
  t := admin_update_support_ticket(t.id, 'open', NULL, NULL);
  IF t.resolved_at IS NOT NULL OR t.assigned_to IS DISTINCT FROM 'sig-orders@example.test' THEN
    RAISE EXCEPTION 'FAIL: reopening kept resolved_at or dropped the assignee';
  END IF;
END $$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT count(*) FROM admin_activity_log WHERE resource_id = 'c2000000-0000-4000-8000-000000000001'
      AND user_email = 'sig-orders@example.test') <> 3 THEN
    RAISE EXCEPTION 'FAIL: ticket changes not audited';
  END IF;
END $$;

ROLLBACK;
\echo 'admin_ops_signals: OK'
