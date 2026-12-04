-- Migrations 076-082 end to end on real records:
--   catalog drafts/publishing, the inventory ledger, discount parity between
--   the cart preview and checkout, COD capture on delivery, verified refunds,
--   and the finance / KPI / timeseries sums built from those orders.
\set ON_ERROR_STOP 1
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'flow-manager@example.test'),
  ('b0000000-0000-4000-8000-000000000002', 'flow-buyer@example.test'),
  ('b0000000-0000-4000-8000-000000000003', 'flow-marketer@example.test');
INSERT INTO admin_users (user_id, role) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'store_manager'),
  ('b0000000-0000-4000-8000-000000000003', 'marketing_manager');
INSERT INTO customers (id, email, first_name, last_name) VALUES
  ('b0000000-0000-4000-8000-000000000002', 'flow-buyer@example.test', 'Flow', 'Buyer')
  ON CONFLICT (id) DO NOTHING;

CREATE TEMP TABLE flow_state (key text PRIMARY KEY, value text);
GRANT ALL ON flow_state TO authenticated, anon;

CREATE FUNCTION pg_temp.as_user(p_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.as_role(p_role text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('role', p_role)::text, true);
$$;

-- 1. Catalog: drafts stay private, publishing needs a sellable listing ------
SELECT pg_temp.as_user('b0000000-0000-4000-8000-000000000001');
SET LOCAL ROLE authenticated;
DO $$
DECLARE r jsonb;
BEGIN
  BEGIN
    PERFORM admin_save_product('{"name":"Flow Tee","slug":"flow-tee","status":"active","price":500,
      "category":"T-Shirts","description":"short"}');
    RAISE EXCEPTION 'FAIL: incomplete listing was published';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;

  r := admin_save_product('{"name":"Flow Tee","slug":"flow-tee","status":"draft","price":500,
    "category":"T-Shirts","sku":"flow-tee-01","description":"Heavyweight cotton tee","material":"Cotton",
    "colors":[{"name":"Black","hex":"#000000","image":"https://img.example.test/tee.jpg"}],
    "sizes":[{"size":"M","initial_quantity":5,"low_stock_threshold":2}],"unit_cost":200}');
  IF r->>'id' <> 'flow-tee' OR NOT (r->>'created')::boolean THEN
    RAISE EXCEPTION 'FAIL: product not created: %', r;
  END IF;
  IF (SELECT sku FROM products WHERE id = 'flow-tee') <> 'FLOW-TEE-01' THEN
    RAISE EXCEPTION 'FAIL: SKU not normalised';
  END IF;
  BEGIN
    PERFORM admin_save_product('{"name":"Other Tee","slug":"other-tee","status":"draft","price":300,
      "category":"T-Shirts","sku":"FLOW-TEE-01"}');
    RAISE EXCEPTION 'FAIL: duplicate SKU accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;

  PERFORM admin_save_product('{"name":"Flow Cardigan","slug":"flow-cardigan","status":"active","price":1000,
    "category":"Cardigans","description":"Brushed fleece cardigan","material":"Cotton",
    "colors":[{"name":"Grey","hex":"#888888","image":"https://img.example.test/cardigan.jpg"}],
    "sizes":[{"size":"L","initial_quantity":3}]}');

  -- Free-text sizes (migration 069: denim is sold in 30, 32 ...).
  PERFORM admin_save_product('{"name":"Flow Denim","slug":"flow-denim","status":"active","price":2850,
    "category":"Denim","description":"Wide-leg dark-wash denim","material":"Cotton",
    "colors":[{"name":"Dark Wash","hex":"#1a1a2e","image":"https://img.example.test/denim.jpg"}],
    "sizes":[{"size":"32","initial_quantity":4},{"size":"30","initial_quantity":2},{"size":"ONE SIZE"}]}');
  IF (SELECT array_agg(size ORDER BY size) FROM product_inventory WHERE product_id = 'flow-denim')
       IS DISTINCT FROM ARRAY['30', '32', 'ONE SIZE'] THEN
    RAISE EXCEPTION 'FAIL: free-text sizes not saved';
  END IF;
  IF (SELECT jsonb_path_query_array(x.szs, '$.size') FROM (
        SELECT f->'sizes' AS szs FROM jsonb_array_elements(admin_inventory_overview('Flow Denim')->'rows') f) x)
       <> '["30", "32", "ONE SIZE"]'::jsonb THEN
    RAISE EXCEPTION 'FAIL: sizes not in display order';
  END IF;
  BEGIN
    PERFORM admin_save_product('{"id":"flow-denim","name":"Flow Denim","slug":"flow-denim","status":"active",
      "price":2850,"category":"Denim","description":"Wide-leg dark-wash denim","material":"Cotton",
      "colors":[{"name":"Dark Wash","hex":"#1a1a2e","image":"https://img.example.test/denim.jpg"}],
      "sizes":[{"size":"30"},{"size":"32"},{"size":"ONE SIZE"},{"size":"<b>"}]}');
    RAISE EXCEPTION 'FAIL: malformed size accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM admin_save_product('{"id":"flow-denim","name":"Flow Denim","slug":"flow-denim","status":"active",
      "price":2850,"category":"Denim","description":"Wide-leg dark-wash denim","material":"Cotton",
      "colors":[{"name":"Dark Wash","hex":"#1a1a2e","image":"https://img.example.test/denim.jpg"}],
      "sizes":[{"size":"30"},{"size":"32"},{"size":"ONE SIZE"},{"size":"one size"}]}');
    RAISE EXCEPTION 'FAIL: same size in two spellings accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF (SELECT array_agg(s ORDER BY size_sort_key(s))
        FROM unnest(ARRAY['32', 'XL', 'one size', 'S', '9.5', '30', 'XXS']) s)
       IS DISTINCT FROM ARRAY['XXS', 'S', 'XL', '9.5', '30', '32', 'one size'] THEN
    RAISE EXCEPTION 'FAIL: size_sort_key order';
  END IF;
END $$;

SELECT pg_temp.as_role('anon');
SET LOCAL ROLE anon;
DO $$
DECLARE n int;
BEGIN
  IF EXISTS (SELECT 1 FROM products WHERE id = 'flow-tee') THEN
    RAISE EXCEPTION 'FAIL: draft product visible to shoppers';
  END IF;
  IF EXISTS (SELECT 1 FROM product_colors WHERE product_id = 'flow-tee') THEN
    RAISE EXCEPTION 'FAIL: draft product colors visible to shoppers';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM products WHERE id = 'flow-cardigan') THEN
    RAISE EXCEPTION 'FAIL: active product hidden from shoppers';
  END IF;
  BEGIN
    SELECT count(*) INTO n FROM product_costs;
  EXCEPTION WHEN insufficient_privilege THEN n := 0;
  END;
  IF n > 0 THEN RAISE EXCEPTION 'FAIL: shoppers can read cost prices'; END IF;
END $$;
RESET ROLE;

-- Drafts cannot be bought even if the id is known.
SELECT pg_temp.as_role('service_role');
DO $$
BEGIN
  PERFORM place_order(NULL, 'flow-draft@example.test', 'G', 'G', '01000000000', 'addr', 'Cairo', 'Cairo', NULL,
    'standard', 'cod', NULL, '[{"product_id":"flow-tee","size":"M","color":"Black","quantity":1}]');
  RAISE EXCEPTION 'FAIL: draft product was sold';
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
END $$;

SELECT pg_temp.as_user('b0000000-0000-4000-8000-000000000001');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM admin_save_product('{"id":"flow-tee","name":"Flow Tee","slug":"flow-tee","status":"active","price":500,
    "category":"T-Shirts","sku":"FLOW-TEE-01","description":"Heavyweight cotton tee","material":"Cotton",
    "colors":[{"name":"Black","hex":"#000000","image":"https://img.example.test/tee.jpg"}],
    "sizes":[{"size":"M"}]}');
  IF (SELECT status FROM products WHERE id = 'flow-tee') <> 'active'
     OR (SELECT is_active FROM products WHERE id = 'flow-tee') IS NOT TRUE
     OR (SELECT published_at FROM products WHERE id = 'flow-tee') IS NULL THEN
    RAISE EXCEPTION 'FAIL: publishing did not sync status/is_active/published_at';
  END IF;
  IF (SELECT unit_cost FROM product_costs WHERE product_id = 'flow-tee') <> 200 THEN
    RAISE EXCEPTION 'FAIL: cost price lost when saving without unit_cost';
  END IF;

  -- 2. Inventory ledger ----------------------------------------------------
  IF NOT EXISTS (SELECT 1 FROM inventory_movements WHERE product_id = 'flow-tee' AND size = 'M'
                 AND reason = 'initial' AND previous_quantity = 0 AND new_quantity = 5
                 AND actor_email = 'flow-manager@example.test') THEN
    RAISE EXCEPTION 'FAIL: opening stock not in the ledger';
  END IF;
  PERFORM admin_adjust_inventory('flow-tee', 'M', 'add', 3, 'restock', 'PO-77');
  PERFORM admin_adjust_inventory('flow-tee', 'M', 'remove', 1, 'damaged', 'torn seam');
  IF (SELECT stock_quantity FROM product_inventory WHERE product_id = 'flow-tee' AND size = 'M') <> 7 THEN
    RAISE EXCEPTION 'FAIL: stock after adjustments is not 7';
  END IF;
  IF (SELECT string_agg(reason || ':' || previous_quantity || '>' || new_quantity || ':' || COALESCE(note, ''), ',' ORDER BY id)
      FROM inventory_movements WHERE product_id = 'flow-tee') <> 'initial:0>5:Size added in product editor,restock:5>8:PO-77,damaged:8>7:torn seam' THEN
    RAISE EXCEPTION 'FAIL: ledger rows wrong: %', (SELECT string_agg(reason || ':' || previous_quantity || '>' || new_quantity, ',' ORDER BY id)
      FROM inventory_movements WHERE product_id = 'flow-tee');
  END IF;
  BEGIN
    PERFORM admin_adjust_inventory('flow-tee', 'M', 'remove', 50, 'lost', NULL);
    RAISE EXCEPTION 'FAIL: stock went negative';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM admin_save_product('{"id":"flow-tee","name":"Flow Tee","slug":"flow-tee","status":"active","price":500,
      "category":"T-Shirts","description":"Heavyweight cotton tee",
      "colors":[{"name":"Black","hex":"#000000","image":"https://img.example.test/tee.jpg"}],
      "sizes":[{"size":"L"}]}');
    RAISE EXCEPTION 'FAIL: size with stock was removed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;

DO $$
BEGIN
  BEGIN
    UPDATE inventory_movements SET new_quantity = 99;
    RAISE EXCEPTION 'FAIL: ledger row was edited';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM inventory_movements;
    RAISE EXCEPTION 'FAIL: ledger row was deleted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- 3. Discount parity: the cart preview and checkout agree -------------------
SELECT pg_temp.as_user('b0000000-0000-4000-8000-000000000003');
SET LOCAL ROLE authenticated;
INSERT INTO discount_codes (code, description, discount_type, discount_value, applies_to, categories, valid_from)
VALUES ('FLOWTEES10', 'Tees only', 'percentage', 10, 'categories', ARRAY['T-Shirts'], now() - interval '1 hour');
RESET ROLE;

SELECT pg_temp.as_role('anon');
SET LOCAL ROLE anon;
DO $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM validate_cart_discount('flowtees10',
    '[{"product_id":"flow-tee","quantity":2},{"product_id":"flow-cardigan","quantity":1}]');
  IF NOT r.valid OR r.discount_amount <> 100 OR r.eligible_subtotal <> 1000 OR r.subtotal <> 2000 THEN
    RAISE EXCEPTION 'FAIL: cart preview wrong: %', row_to_json(r);
  END IF;
  SELECT * INTO r FROM validate_cart_discount('FLOWTEES10', '[{"product_id":"flow-cardigan","quantity":1}]');
  IF r.valid THEN RAISE EXCEPTION 'FAIL: restricted code accepted for ineligible cart'; END IF;
  -- Old clients that only send a subtotal are told to refresh rather than shown a wrong amount.
  SELECT * INTO r FROM validate_discount_code('FLOWTEES10', 2000);
  IF r.valid THEN RAISE EXCEPTION 'FAIL: subtotal-only validation accepted a restricted code'; END IF;
END $$;
RESET ROLE;

SELECT pg_temp.as_role('service_role');
DO $$
DECLARE v orders;
BEGIN
  v := place_order('b0000000-0000-4000-8000-000000000002', 'flow-buyer@example.test', 'Flow', 'Buyer',
    '01000000000', '1 Test St', 'Cairo', 'Cairo', NULL, 'standard', 'cod', 'flowtees10',
    '[{"product_id":"flow-tee","size":"M","color":"Black","quantity":2},
      {"product_id":"flow-cardigan","size":"L","color":"Grey","quantity":1}]');
  IF v.discount_amount <> 100 OR v.subtotal <> 2000 OR v.discount_code <> 'FLOWTEES10'
     OR v.total <> v.subtotal - v.discount_amount + v.shipping_cost THEN
    RAISE EXCEPTION 'FAIL: checkout discount differs from preview: %', row_to_json(v);
  END IF;
  INSERT INTO flow_state VALUES ('order_a', v.id::text);

  -- 4. Oversell prevention and the order side of the ledger --------------
  IF NOT EXISTS (SELECT 1 FROM inventory_movements WHERE order_id = v.id AND product_id = 'flow-tee'
                 AND reason = 'order_placed' AND delta = -2) THEN
    RAISE EXCEPTION 'FAIL: sale not recorded in the ledger';
  END IF;
  IF (SELECT unit_cost FROM order_item_costs c JOIN order_items i ON i.id = c.order_item_id
      WHERE i.order_id = v.id AND i.product_id = 'flow-tee' AND c.source = 'at_order') <> 200 THEN
    RAISE EXCEPTION 'FAIL: cost not captured at order time';
  END IF;
  IF EXISTS (SELECT 1 FROM order_item_costs c JOIN order_items i ON i.id = c.order_item_id
             WHERE i.order_id = v.id AND i.product_id = 'flow-cardigan') THEN
    RAISE EXCEPTION 'FAIL: invented a cost for a product without one';
  END IF;
  BEGIN
    PERFORM place_order(NULL, 'flow-over@example.test', 'G', 'G', '01000000000', 'addr', 'Cairo', 'Cairo', NULL,
      'standard', 'cod', NULL, '[{"product_id":"flow-tee","size":"M","color":"Black","quantity":6}]');
    RAISE EXCEPTION 'FAIL: oversold';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    IF SQLERRM NOT LIKE '%only has 5 in stock%' THEN RAISE EXCEPTION 'FAIL: wrong oversell error: %', SQLERRM; END IF;
  END;

  -- Order B: cancelled before shipping -> payment voided, stock restored.
  v := place_order(NULL, 'flow-guest@example.test', 'G', 'G', '01000000000', 'addr', 'Giza', 'Giza', NULL,
    'standard', 'cod', NULL, '[{"product_id":"flow-tee","size":"M","color":"Black","quantity":1}]');
  PERFORM update_order_status(v.id, 'cancelled', NULL, NULL, 'customer changed mind',
    'b0000000-0000-4000-8000-000000000001');
  SELECT * INTO v FROM orders WHERE id = v.id;
  IF v.payment_status <> 'voided' THEN RAISE EXCEPTION 'FAIL: cancelled unpaid order is %', v.payment_status; END IF;
  IF (SELECT stock_quantity FROM product_inventory WHERE product_id = 'flow-tee' AND size = 'M') <> 5 THEN
    RAISE EXCEPTION 'FAIL: cancelled order did not restock';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM inventory_movements WHERE order_id = v.id AND reason = 'order_cancelled'
                 AND delta = 1 AND actor_email = 'flow-manager@example.test') THEN
    RAISE EXCEPTION 'FAIL: restock not attributed in the ledger';
  END IF;
  INSERT INTO flow_state VALUES ('order_b', v.id::text);

  -- Order C: last period's order, for the comparison window.
  v := place_order(NULL, 'flow-old@example.test', 'G', 'G', '01000000000', 'addr', 'Alexandria', 'Alexandria', NULL,
    'standard', 'cod', NULL, '[{"product_id":"flow-cardigan","size":"L","color":"Grey","quantity":1}]');
  UPDATE orders SET placed_at = now() - interval '10 days' WHERE id = v.id;
  INSERT INTO flow_state VALUES ('order_c', v.id::text);
END $$;

-- 5. COD payment is captured only by delivery; refunds need verification ----
DO $$
DECLARE
  v_id uuid := (SELECT value FROM flow_state WHERE key = 'order_a')::uuid;
  v orders;
BEGIN
  PERFORM update_order_status(v_id, 'processing', NULL, NULL, NULL, 'b0000000-0000-4000-8000-000000000001');
  PERFORM update_order_status(v_id, 'shipped', 'TRK-1', NULL, NULL, 'b0000000-0000-4000-8000-000000000001');
  SELECT * INTO v FROM orders WHERE id = v_id;
  IF v.payment_status IS DISTINCT FROM 'pending' OR v.paid_at IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: shipped COD order counted as paid';
  END IF;
  v := update_order_status(v_id, 'delivered', NULL, NULL, NULL, 'b0000000-0000-4000-8000-000000000001');
  IF v.payment_status <> 'paid' OR v.paid_at IS NULL OR v.fulfillment_status <> 'fulfilled' THEN
    RAISE EXCEPTION 'FAIL: delivery did not record the COD payment: %', row_to_json(v);
  END IF;
  IF (SELECT sum(amount) FROM payment_attempts WHERE order_id = v_id AND status = 'captured') <> v.total THEN
    RAISE EXCEPTION 'FAIL: captured amount differs from the order total';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM admin_activity_log WHERE action = 'order.status_changed' AND resource_id = v_id::text
                 AND user_email = 'flow-manager@example.test' AND new_value->>'status' = 'delivered') THEN
    RAISE EXCEPTION 'FAIL: status change not audited with the admin';
  END IF;
  BEGIN
    PERFORM update_order_status(v_id, 'refunded', NULL, NULL, NULL, 'b0000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'FAIL: refunded without a verified refund';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
END $$;

SELECT pg_temp.as_user('b0000000-0000-4000-8000-000000000001');
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_id uuid := (SELECT value FROM flow_state WHERE key = 'order_a')::uuid;
  v_refund refunds;
  v_other refunds;
  v_total integer := (SELECT total FROM orders WHERE id = (SELECT value FROM flow_state WHERE key = 'order_a')::uuid);
  n int;
BEGIN
  BEGIN
    PERFORM admin_create_refund((SELECT value FROM flow_state WHERE key = 'order_b')::uuid, 100, 'cash', 'not paid');
    RAISE EXCEPTION 'FAIL: refund created for an order that was never paid';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM admin_create_refund(v_id, v_total + 1, 'cash', 'too much');
    RAISE EXCEPTION 'FAIL: refund larger than the amount collected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;

  v_refund := admin_create_refund(v_id, 300, 'instapay', 'damaged item');
  IF v_refund.status <> 'pending' THEN RAISE EXCEPTION 'FAIL: new refund is %', v_refund.status; END IF;
  BEGIN
    PERFORM admin_complete_refund(v_refund.id, '', NULL);
    RAISE EXCEPTION 'FAIL: refund completed without a reference';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
  -- No direct table writes: the RPC is the only way to complete a refund.
  UPDATE refunds SET status = 'completed' WHERE id = v_refund.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: admin completed a refund by editing the table'; END IF;
  UPDATE orders SET payment_status = 'paid' WHERE id = (SELECT value FROM flow_state WHERE key = 'order_b')::uuid;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: admin marked an order paid by editing the table'; END IF;

  v_refund := admin_complete_refund(v_refund.id, 'IPN-998877', 'Sent from the store account');
  IF v_refund.status <> 'completed' OR v_refund.verified_by <> 'b0000000-0000-4000-8000-000000000001'
     OR v_refund.provider_refund_id <> 'IPN-998877' THEN
    RAISE EXCEPTION 'FAIL: refund completion not verified: %', row_to_json(v_refund);
  END IF;
  IF (SELECT payment_status FROM orders WHERE id = v_id) <> 'partially_refunded' THEN
    RAISE EXCEPTION 'FAIL: partial refund did not update payment status';
  END IF;

  v_other := admin_create_refund(v_id, 50, 'cash', 'goodwill');
  PERFORM admin_fail_refund(v_other.id, 'customer declined');
  IF (SELECT status FROM refunds WHERE id = v_other.id) <> 'failed' THEN
    RAISE EXCEPTION 'FAIL: refund not marked failed';
  END IF;
END $$;
RESET ROLE;

DO $$
BEGIN
  BEGIN
    UPDATE refunds SET status = 'completed', provider_refund_id = NULL, verified_at = NULL
    WHERE status = 'failed' AND reason = 'goodwill';
    RAISE EXCEPTION 'FAIL: unverified refund stored as completed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

-- 6. Finance, KPIs and timeseries agree with the records above ---------------
INSERT INTO operating_expenses (category, description, amount, incurred_on) VALUES
  ('marketing', 'Flow ads', 150, (now() AT TIME ZONE 'Africa/Cairo')::date),
  ('payment_fees', 'Courier COD fee', 50, (now() AT TIME ZONE 'Africa/Cairo')::date);

SELECT pg_temp.as_user('b0000000-0000-4000-8000-000000000001');
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_a orders := (SELECT o FROM orders o WHERE id = (SELECT value FROM flow_state WHERE key = 'order_a')::uuid);
  v_c orders := (SELECT o FROM orders o WHERE id = (SELECT value FROM flow_state WHERE key = 'order_c')::uuid);
  v_from timestamptz := now() - interval '7 days';
  v_to timestamptz := now() + interval '1 hour';
  k jsonb;
  f jsonb;
  s jsonb;
  b jsonb;
BEGIN
  k := admin_kpis(v_from, v_to, v_from - interval '7 days', v_from);
  IF (k->'current'->>'orders')::int <> 1 OR (k->'current'->>'orders_placed')::int <> 2
     OR (k->'current'->>'cancelled')::int <> 1 OR (k->'current'->>'completed')::int <> 1
     OR (k->'current'->>'gross_sales')::int <> 2000 OR (k->'current'->>'discounts')::int <> 100
     OR (k->'current'->>'refunds')::int <> 300 OR (k->'current'->>'refunds_count')::int <> 1
     OR (k->'current'->>'total_revenue')::int <> v_a.total OR (k->'current'->>'collected')::int <> v_a.total
     OR (k->'current'->>'units')::int <> 3 OR (k->'current'->>'customers')::int <> 1
     OR (k->'current'->>'cogs')::int <> 400 THEN
    RAISE EXCEPTION 'FAIL: current-period KPIs wrong: %', k->'current';
  END IF;
  IF (k->'previous'->>'orders')::int <> 1 OR (k->'previous'->>'gross_sales')::int <> 1000
     OR (k->'previous'->>'total_revenue')::int <> v_c.total THEN
    RAISE EXCEPTION 'FAIL: previous-period KPIs wrong: %', k->'previous';
  END IF;
  IF NOT (k->>'can_view_revenue')::boolean OR NOT (k->>'can_view_costs')::boolean THEN
    RAISE EXCEPTION 'FAIL: store manager lacks revenue/cost visibility';
  END IF;

  f := admin_finance_report(v_from, v_to, 'day', 'Africa/Cairo');
  IF (f->'summary'->>'gross_sales')::int <> 2000 OR (f->'summary'->>'discounts')::int <> 100
     OR (f->'summary'->>'refunds')::int <> 300 OR (f->'summary'->>'cogs')::int <> 400
     OR (f->'summary'->>'costed_units')::int <> 2 OR (f->'summary'->>'kept_units')::int <> 3
     OR (f->'summary'->>'uncosted_sales')::int <> 1000 OR (f->>'expenses_total')::int <> 200 THEN
    RAISE EXCEPTION 'FAIL: finance summary wrong: % expenses %', f->'summary', f->'expenses_total';
  END IF;
  IF (SELECT sum((x->>'gross_sales')::int) FROM jsonb_array_elements(f->'series') x) <> 2000
     OR (SELECT sum((x->>'refunds')::int) FROM jsonb_array_elements(f->'series') x) <> 300
     OR (SELECT sum((x->>'expenses')::int) FROM jsonb_array_elements(f->'series') x) <> 200
     OR (SELECT sum((x->>'payment_fees')::int) FROM jsonb_array_elements(f->'series') x) <> 50 THEN
    RAISE EXCEPTION 'FAIL: finance series does not add up to the summary';
  END IF;
  IF jsonb_array_length(f->'series') NOT BETWEEN 8 AND 9 THEN
    RAISE EXCEPTION 'FAIL: daily series should have one bucket per day, got %', jsonb_array_length(f->'series');
  END IF;

  s := admin_sales_timeseries(v_from - interval '7 days', v_to, 'week', 'Africa/Cairo');
  IF (SELECT sum((x->>'gross_sales')::int) FROM jsonb_array_elements(s) x) <> 3000
     OR (SELECT sum((x->>'orders')::int) FROM jsonb_array_elements(s) x) <> 2 THEN
    RAISE EXCEPTION 'FAIL: weekly timeseries does not match orders: %', s;
  END IF;

  b := admin_sales_breakdown(v_from, v_to, 'category', 10);
  IF (SELECT (x->>'revenue')::int FROM jsonb_array_elements(b) x WHERE x->>'key' = 'T-Shirts') <> 1000
     OR (SELECT (x->>'units')::int FROM jsonb_array_elements(b) x WHERE x->>'key' = 'T-Shirts') <> 2
     OR (SELECT (x->>'cogs')::int FROM jsonb_array_elements(b) x WHERE x->>'key' = 'T-Shirts') <> 400
     OR (SELECT (x->>'revenue')::int FROM jsonb_array_elements(b) x WHERE x->>'key' = 'Cardigans') <> 1000 THEN
    RAISE EXCEPTION 'FAIL: category breakdown wrong: %', b;
  END IF;

  b := admin_discount_performance(v_from, v_to);
  IF (SELECT (x->>'orders')::int FROM jsonb_array_elements(b->'codes') x WHERE x->>'code' = 'FLOWTEES10') <> 1
     OR (SELECT (x->>'discount_given')::int FROM jsonb_array_elements(b->'codes') x WHERE x->>'code' = 'FLOWTEES10') <> 100 THEN
    RAISE EXCEPTION 'FAIL: discount performance wrong: %', b->'codes';
  END IF;
END $$;
RESET ROLE;

ROLLBACK;
\echo 'admin_commerce_flows: OK'
