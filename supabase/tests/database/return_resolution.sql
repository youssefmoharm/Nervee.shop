-- resolve_return_request (migration 056): admin-only, valid transitions only,
-- completing a cancellation cancels the order and restores stock atomically.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('a1000000-0000-0000-0000-00000000000a', 'ret-cust@example.test'),
  ('c1000000-0000-0000-0000-00000000000c', 'ret-admin@example.test');
INSERT INTO customers (id, email, first_name, last_name)
  VALUES ('a1000000-0000-0000-0000-00000000000a', 'ret-cust@example.test', 'R', 'C') ON CONFLICT (id) DO NOTHING;
INSERT INTO admin_users (user_id, role) VALUES ('c1000000-0000-0000-0000-00000000000c', 'admin');
INSERT INTO products (id, slug, name, category, price, description, material, care)
  VALUES ('ret-p', 'ret-p', 'Ret Tee', 'T-Shirts', 400, 'd', 'm', '[]');
INSERT INTO product_inventory (product_id, size, stock_quantity, in_stock) VALUES ('ret-p', 'S', 2, true);

CREATE TEMP TABLE ret_ctx (order_id uuid, req_id uuid);
GRANT ALL ON ret_ctx TO authenticated;
DO $$
DECLARE v_order orders; v_req uuid;
BEGIN
  v_order := place_order('a1000000-0000-0000-0000-00000000000a', 'ret-cust@example.test', 'R', 'C',
    '01000000000', 'a', 'Cairo', 'Cairo', NULL, 'standard', 'cod', NULL,
    '[{"product_id":"ret-p","size":"S","color":"Black","quantity":2}]');
  INSERT INTO order_return_requests (order_id, customer_id, type, reason)
    VALUES (v_order.id, 'a1000000-0000-0000-0000-00000000000a', 'cancellation', 'Changed my mind about it')
    RETURNING id INTO v_req;
  INSERT INTO ret_ctx VALUES (v_order.id, v_req);
  IF (SELECT stock_quantity FROM product_inventory WHERE product_id = 'ret-p') <> 0 THEN
    RAISE EXCEPTION 'FAIL: fixture order did not reserve stock';
  END IF;
END $$;

-- customer: cannot resolve, cannot write the table
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
DO $$
BEGIN
  BEGIN
    PERFORM resolve_return_request((SELECT req_id FROM ret_ctx), 'approved', 'pending');
    RAISE EXCEPTION 'FAIL: customer resolved own request';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE order_return_requests SET status = 'completed';
    RAISE EXCEPTION 'FAIL: customer updated return status directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- admin: pending -> completed is rejected; pending -> approved -> completed works
SELECT set_config('request.jwt.claims', '{"sub":"c1000000-0000-0000-0000-00000000000c","role":"authenticated"}', true);
DO $$
BEGIN
  BEGIN
    PERFORM resolve_return_request((SELECT req_id FROM ret_ctx), 'completed', 'pending');
    RAISE EXCEPTION 'FAIL: skipped approval step';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM resolve_return_request((SELECT req_id FROM ret_ctx), 'approved', 'approved');
    RAISE EXCEPTION 'FAIL: stale expected status accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
  PERFORM resolve_return_request((SELECT req_id FROM ret_ctx), 'approved', 'pending');
  PERFORM resolve_return_request((SELECT req_id FROM ret_ctx), 'completed', 'approved');
END $$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT status FROM orders WHERE id = (SELECT order_id FROM ret_ctx)) <> 'cancelled' THEN
    RAISE EXCEPTION 'FAIL: completed cancellation did not cancel the order';
  END IF;
  IF (SELECT stock_quantity FROM product_inventory WHERE product_id = 'ret-p') <> 2 THEN
    RAISE EXCEPTION 'FAIL: stock not restored on cancellation';
  END IF;
  IF (SELECT resolved_by FROM order_return_requests WHERE id = (SELECT req_id FROM ret_ctx))
     <> 'c1000000-0000-0000-0000-00000000000c' THEN
    RAISE EXCEPTION 'FAIL: resolver not recorded';
  END IF;
END $$;
ROLLBACK;
