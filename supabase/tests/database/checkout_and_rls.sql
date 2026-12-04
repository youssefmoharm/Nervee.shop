-- End-to-end database checks for checkout, inventory, guest lookup, audit
-- and role isolation. Runs as superuser and switches into the PostgREST
-- roles (anon / authenticated) with request.jwt.claims, exactly like an API
-- request. Everything happens in one transaction that is rolled back.
\set ON_ERROR_STOP 1
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-0000-0000-00000000000a', 'cust-a@example.test'),
  ('b0000000-0000-0000-0000-00000000000b', 'cust-b@example.test'),
  ('c0000000-0000-0000-0000-00000000000c', 'admin@example.test');
INSERT INTO customers (id, email, first_name, last_name)
  SELECT id, email, 'T', 'T' FROM auth.users WHERE email LIKE '%@example.test'
  ON CONFLICT (id) DO NOTHING;
INSERT INTO admin_users (user_id, role) VALUES ('c0000000-0000-0000-0000-00000000000c', 'admin');
INSERT INTO products (id, slug, name, category, price, description, material, care)
  VALUES ('tap-p1', 'tap-p1', 'Tap Tee', 'T-Shirts', 500, 'd', 'm', '[]');
INSERT INTO product_inventory (product_id, size, stock_quantity, in_stock) VALUES ('tap-p1', 'M', 3, true);
INSERT INTO discount_codes (code, discount_type, discount_value, is_active, usage_limit)
  VALUES ('TAPTEN', 'percentage', 10, true, 1);

-- 1. place_order works, re-prices from the DB and decrements stock --------
DO $$
DECLARE r RECORD;
BEGIN
  SELECT * INTO r FROM place_order_with_idempotency(
    'a0000000-0000-0000-0000-00000000000a', 'cust-a@example.test', 'A', 'A', '01000000000',
    'addr', 'Cairo', 'Cairo', NULL, 'standard', 'cod', 'taPTen',
    '[{"product_id":"tap-p1","size":"M","color":"Black","quantity":1,"price":1},
      {"product_id":"tap-p1","size":"M","color":"Black","quantity":1}]'::jsonb,
    'tap-key-1');
  IF r.is_duplicate THEN RAISE EXCEPTION 'FAIL: first submit flagged duplicate'; END IF;
  -- 2 x 500 = 1000, 10%% off = 100, +100 standard shipping (< 2000)
  IF r.total <> 1000 - 100 + 100 THEN RAISE EXCEPTION 'FAIL: total % (client price must be ignored)', r.total; END IF;
  IF r.order_number !~ '^NRV-[0-9]{6}$' THEN RAISE EXCEPTION 'FAIL: order number %', r.order_number; END IF;
  IF (SELECT stock_quantity FROM product_inventory WHERE product_id = 'tap-p1') <> 1 THEN
    RAISE EXCEPTION 'FAIL: stock not decremented';
  END IF;
  IF (SELECT usage_count FROM discount_codes WHERE code = 'TAPTEN') <> 1 THEN
    RAISE EXCEPTION 'FAIL: discount usage not counted';
  END IF;
END $$;

-- 2. Same idempotency key = same order, no second stock decrement ---------
DO $$
DECLARE r RECORD;
BEGIN
  SELECT * INTO r FROM place_order_with_idempotency(
    'a0000000-0000-0000-0000-00000000000a', 'cust-a@example.test', 'A', 'A', '01000000000',
    'addr', 'Cairo', 'Cairo', NULL, 'standard', 'cod', NULL,
    '[{"product_id":"tap-p1","size":"M","color":"Black","quantity":1}]'::jsonb, 'tap-key-1');
  IF NOT r.is_duplicate THEN RAISE EXCEPTION 'FAIL: retry created a second order'; END IF;
  IF (SELECT count(*) FROM orders WHERE customer_id = 'a0000000-0000-0000-0000-00000000000a') <> 1 THEN
    RAISE EXCEPTION 'FAIL: duplicate order rows';
  END IF;
  IF (SELECT stock_quantity FROM product_inventory WHERE product_id = 'tap-p1') <> 1 THEN
    RAISE EXCEPTION 'FAIL: retry decremented stock again';
  END IF;
END $$;

-- 3. Another customer cannot replay someone else's key --------------------
DO $$
BEGIN
  BEGIN
    PERFORM place_order_with_idempotency(
      'b0000000-0000-0000-0000-00000000000b', 'cust-b@example.test', 'B', 'B', '01000000000',
      'addr', 'Cairo', 'Cairo', NULL, 'standard', 'cod', NULL,
      '[{"product_id":"tap-p1","size":"M","color":"Black","quantity":1}]'::jsonb, 'tap-key-1');
    RAISE EXCEPTION 'FAIL: foreign idempotency key accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
END $$;

-- 4. Overselling is rejected and leaves stock untouched -------------------
DO $$
BEGIN
  BEGIN
    PERFORM place_order(NULL, 'guest@example.test', 'G', 'G', '01000000000', 'addr', 'Cairo',
      'Cairo', NULL, 'standard', 'cod', NULL,
      '[{"product_id":"tap-p1","size":"M","color":"Black","quantity":2}]'::jsonb);
    RAISE EXCEPTION 'FAIL: oversold';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    IF SQLERRM NOT LIKE '%only has 1 in stock%' THEN RAISE EXCEPTION 'FAIL: wrong error %', SQLERRM; END IF;
  END;
  IF (SELECT stock_quantity FROM product_inventory WHERE product_id = 'tap-p1') <> 1 THEN
    RAISE EXCEPTION 'FAIL: failed order changed stock';
  END IF;
END $$;

-- 5. Guest lookup needs the real token -------------------------------------
DO $$
DECLARE v_order orders; v_token TEXT := repeat('ab', 32); n INT;
BEGIN
  v_order := place_order(NULL, 'guest@example.test', 'G', 'G', '01000000000', 'addr', 'Cairo',
    'Cairo', NULL, 'standard', 'cod', NULL,
    '[{"product_id":"tap-p1","size":"M","color":"Black","quantity":1}]'::jsonb);
  INSERT INTO guest_orders (email, order_number, verification_token, token_hash, order_id, expires_at)
  VALUES ('guest@example.test', v_order.order_number, v_token,
          encode(extensions.digest(v_token, 'sha256'), 'hex'), v_order.id, now() + interval '1 day');
  SELECT count(*) INTO n FROM lookup_guest_order('GUEST@example.test', lower(v_order.order_number), v_token);
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: valid guest token rejected'; END IF;
  SELECT count(*) INTO n FROM lookup_guest_order('guest@example.test', v_order.order_number, repeat('cd', 32));
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: wrong guest token accepted'; END IF;
  -- a row with an empty legacy token must never match a missing/short token
  UPDATE guest_orders SET token_hash = NULL, verification_token = '' WHERE order_id = v_order.id;
  SELECT count(*) INTO n FROM lookup_guest_order('guest@example.test', v_order.order_number, '');
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: empty token matched'; END IF;
  SELECT count(*) INTO n FROM lookup_guest_order('guest@example.test', v_order.order_number, NULL);
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: NULL token matched'; END IF;
END $$;

-- 6. Customers: own data only, no writes to trusted columns ---------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM orders;            IF n <> 0 THEN RAISE EXCEPTION 'FAIL: B sees % foreign orders', n; END IF;
  SELECT count(*) INTO n FROM order_items;       IF n <> 0 THEN RAISE EXCEPTION 'FAIL: B sees foreign order items'; END IF;
  SELECT count(*) INTO n FROM customers WHERE id <> auth.uid(); IF n <> 0 THEN RAISE EXCEPTION 'FAIL: B sees other customers'; END IF;
  UPDATE products SET price = 1 WHERE id = 'tap-p1';
  UPDATE product_inventory SET stock_quantity = 999 WHERE product_id = 'tap-p1';
  UPDATE customers SET email = 'x@x' WHERE id = 'a0000000-0000-0000-0000-00000000000a';
  BEGIN INSERT INTO admin_users (user_id, role) VALUES (auth.uid(), 'super_admin');
    RAISE EXCEPTION 'FAIL: customer self-promoted to admin';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM place_order(auth.uid(), 'b@x', 'B', 'B', '0', 'a', 'c', 'g', NULL, 'standard', 'cod', NULL, '[]');
    RAISE EXCEPTION 'FAIL: customer can call place_order directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM update_order_status((SELECT gen_random_uuid()), 'delivered');
    RAISE EXCEPTION 'FAIL: customer can call update_order_status';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM orders; IF n <> 1 THEN RAISE EXCEPTION 'FAIL: A should see exactly own order, saw %', n; END IF;
  UPDATE orders SET payment_status = 'paid', total = 1;
  BEGIN
    INSERT INTO orders (order_number, email, first_name, last_name, phone, address, city, governorate,
      subtotal, shipping_cost, discount_amount, total, delivery_method, status, payment_status, payment_provider)
    VALUES ('NRV-FAKE', 'a@x', 'A', 'A', '0', 'a', 'c', 'g', 1, 0, 0, 1, 'standard', 'placed', 'paid', 'cod');
    RAISE EXCEPTION 'FAIL: customer inserted an order directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM orders WHERE payment_status = 'paid' OR total = 1) THEN RAISE EXCEPTION 'FAIL: customer changed payment status / total'; END IF;
  IF (SELECT price FROM products WHERE id = 'tap-p1') <> 500 THEN RAISE EXCEPTION 'FAIL: customer changed a price'; END IF;
  IF (SELECT stock_quantity FROM product_inventory WHERE product_id = 'tap-p1') <> 0 THEN RAISE EXCEPTION 'FAIL: customer changed stock'; END IF;
  IF (SELECT email FROM customers WHERE id = 'a0000000-0000-0000-0000-00000000000a') = 'x@x' THEN RAISE EXCEPTION 'FAIL: customer edited another customer'; END IF;
END $$;

-- 7. Anonymous visitors: catalogue yes, private data no -------------------
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM products WHERE id = 'tap-p1'; IF n <> 1 THEN RAISE EXCEPTION 'FAIL: anon cannot read catalogue'; END IF;
  SELECT count(*) INTO n FROM product_inventory WHERE product_id = 'tap-p1' AND in_stock IS NOT NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: anon cannot read availability'; END IF;
  BEGIN PERFORM 1 FROM orders; RAISE EXCEPTION 'FAIL: anon can read orders';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM customers; RAISE EXCEPTION 'FAIL: anon can read customers';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM admin_dashboard_overview; RAISE EXCEPTION 'FAIL: anon can read revenue view';
  EXCEPTION WHEN insufficient_privilege OR undefined_table THEN NULL; END;
END $$;
RESET ROLE;

-- 8. Admin writes succeed and are audited ---------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c0000000-0000-0000-0000-00000000000c","role":"authenticated"}', true);
UPDATE product_inventory SET stock_quantity = 5, in_stock = true WHERE product_id = 'tap-p1';
DO $$
BEGIN
  IF (SELECT count(*) FROM orders) < 2 THEN RAISE EXCEPTION 'FAIL: admin cannot see all orders'; END IF;
END $$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT stock_quantity FROM product_inventory WHERE product_id = 'tap-p1') <> 5 THEN RAISE EXCEPTION 'FAIL: admin stock update lost'; END IF;
  -- Since migration 078 stock changes are audited by the inventory ledger.
  IF NOT EXISTS (SELECT 1 FROM admin_activity_log WHERE resource_type = 'product_inventory' AND action = 'inventory.adjusted') THEN
    RAISE EXCEPTION 'FAIL: admin inventory change not audited';
  END IF;
END $$;

ROLLBACK;
