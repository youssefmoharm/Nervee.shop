-- Migration 075: roles & permissions are enforced by the database.
--   * each built-in role gets exactly what the matrix grants
--   * customers and under-privileged admins are refused by RLS and RPCs
--   * the audit log is append-only; the last Super Admin cannot be removed
\set ON_ERROR_STOP 1
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'rbac-super@example.test'),
  ('a0000000-0000-4000-8000-000000000002', 'rbac-manager@example.test'),
  ('a0000000-0000-4000-8000-000000000003', 'rbac-inventory@example.test'),
  ('a0000000-0000-4000-8000-000000000004', 'rbac-orders@example.test'),
  ('a0000000-0000-4000-8000-000000000005', 'rbac-analyst@example.test'),
  ('a0000000-0000-4000-8000-000000000006', 'rbac-customer@example.test'),
  ('a0000000-0000-4000-8000-000000000007', 'rbac-new@example.test');
DELETE FROM admin_users WHERE role = 'super_admin';
INSERT INTO admin_users (user_id, role) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'super_admin'),
  ('a0000000-0000-4000-8000-000000000002', 'admin'),            -- legacy name
  ('a0000000-0000-4000-8000-000000000003', 'inventory_manager'),
  ('a0000000-0000-4000-8000-000000000004', 'order_manager'),
  ('a0000000-0000-4000-8000-000000000005', 'analyst');
INSERT INTO products (id, slug, name, category, price, description, material, care)
  VALUES ('rbac-p', 'rbac-p', 'RBAC Tee', 'T-Shirts', 400, 'A fixture tee', 'cotton', '[]');
INSERT INTO product_inventory (product_id, size, stock_quantity, in_stock) VALUES ('rbac-p', 'M', 10, true);
INSERT INTO product_costs (product_id, unit_cost) VALUES ('rbac-p', 150);
INSERT INTO customers (id, email, first_name, last_name)
  SELECT id, email, 'T', 'T' FROM auth.users WHERE email LIKE 'rbac-%@example.test'
  ON CONFLICT (id) DO NOTHING;
INSERT INTO orders (id, order_number, customer_id, email, first_name, last_name, phone, address, city, governorate,
  subtotal, shipping_cost, total, delivery_method, status, payment_provider)
VALUES ('a1000000-0000-4000-8000-000000000001', 'RBAC-ORD-1', 'a0000000-0000-4000-8000-000000000006',
  'rbac-customer@example.test', 'T', 'T', '01000000000', '1 Test St', 'Cairo', 'Cairo', 400, 0, 400,
  'standard', 'placed', 'cod');

CREATE TEMP TABLE rbac_result (check_name text, ok boolean, detail text);
GRANT ALL ON rbac_result TO authenticated, anon;

CREATE FUNCTION pg_temp.as_user(p_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

DO $$
BEGIN
  IF (SELECT role FROM admin_users WHERE user_id = 'a0000000-0000-4000-8000-000000000002') <> 'store_manager' THEN
    RAISE EXCEPTION 'FAIL: legacy role admin was not mapped to store_manager';
  END IF;
  IF (SELECT count(*) FROM admin_roles WHERE is_system) <> 6 THEN
    RAISE EXCEPTION 'FAIL: expected 6 built-in roles';
  END IF;
END $$;

SET LOCAL ROLE authenticated;

-- Analyst: read-only.
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000005');
DO $$
DECLARE n int;
BEGIN
  INSERT INTO rbac_result VALUES ('analyst_has_analytics', admin_has_permission('analytics.view'), NULL);
  INSERT INTO rbac_result VALUES ('analyst_no_products_write', NOT admin_has_permission('products.write'), NULL);
  UPDATE products SET price = 1 WHERE id = 'rbac-p';
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO rbac_result VALUES ('analyst_cannot_update_products', n = 0, n || ' rows');
  BEGIN
    PERFORM admin_save_product('{"id":"rbac-p","name":"X","slug":"rbac-p","category":"T-Shirts","price":10}');
    INSERT INTO rbac_result VALUES ('analyst_cannot_save_product', false, 'saved');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO rbac_result VALUES ('analyst_cannot_save_product', true, SQLERRM);
  END;
  BEGIN
    PERFORM admin_adjust_inventory('rbac-p', 'M', 'set', 1, 'correction', NULL);
    INSERT INTO rbac_result VALUES ('analyst_cannot_adjust_stock', false, 'adjusted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO rbac_result VALUES ('analyst_cannot_adjust_stock', true, SQLERRM);
  END;
  PERFORM admin_kpis(now() - interval '7 days', now(), now() - interval '14 days', now() - interval '7 days');
  INSERT INTO rbac_result VALUES ('analyst_reads_kpis', true, NULL);
  SELECT count(*) INTO n FROM orders;
  INSERT INTO rbac_result VALUES ('analyst_no_order_pii', n = 0, n || ' orders visible');
  SELECT count(*) INTO n FROM product_costs;
  INSERT INTO rbac_result VALUES ('analyst_reads_costs', n = 1, n || ' cost rows');
END $$;

-- Inventory manager: stock yes, finance no.
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
DO $$
DECLARE n int;
BEGIN
  PERFORM admin_adjust_inventory('rbac-p', 'M', 'add', 5, 'restock', 'PO-1');
  INSERT INTO rbac_result VALUES ('inventory_can_restock', true, NULL);
  SELECT count(*) INTO n FROM product_costs;
  INSERT INTO rbac_result VALUES ('inventory_no_costs', n = 0, n || ' cost rows');
  BEGIN
    PERFORM admin_finance_report(now() - interval '30 days', now(), 'day', 'Africa/Cairo');
    INSERT INTO rbac_result VALUES ('inventory_no_finance', false, 'finance returned');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO rbac_result VALUES ('inventory_no_finance', true, SQLERRM);
  END;
  INSERT INTO rbac_result VALUES ('inventory_kpis_hide_money',
    NOT ((admin_kpis(now() - interval '7 days', now(), now() - interval '14 days', now() - interval '7 days')
      -> 'current') ? 'total_revenue'), NULL);
END $$;

-- Order manager: orders yes, refunds and team no.
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
DO $$
DECLARE n int;
BEGIN
  INSERT INTO rbac_result VALUES ('orders_has_orders_write', admin_has_permission('orders.write'), NULL);
  SELECT count(*) INTO n FROM orders;
  INSERT INTO rbac_result VALUES ('orders_reads_orders', n = 1, n || ' orders visible');
  BEGIN
    PERFORM admin_create_refund(gen_random_uuid(), 100, 'cash', 'test refund');
    INSERT INTO rbac_result VALUES ('orders_cannot_refund', false, 'created');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO rbac_result VALUES ('orders_cannot_refund', true, SQLERRM);
  END;
  BEGIN
    PERFORM admin_update_member('a0000000-0000-4000-8000-000000000005', 'super_admin', NULL);
    INSERT INTO rbac_result VALUES ('orders_cannot_manage_team', false, 'promoted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO rbac_result VALUES ('orders_cannot_manage_team', true, SQLERRM);
  END;
END $$;

-- Store manager: everything but the team.
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
DO $$
BEGIN
  INSERT INTO rbac_result VALUES ('manager_has_refunds', admin_has_permission('orders.refund'), NULL);
  BEGIN
    PERFORM admin_list_team();
    INSERT INTO rbac_result VALUES ('manager_cannot_list_team', false, 'listed');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO rbac_result VALUES ('manager_cannot_list_team', true, SQLERRM);
  END;
END $$;

-- A customer: no admin surface at all.
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000006');
DO $$
DECLARE n int;
BEGIN
  INSERT INTO rbac_result VALUES ('customer_no_access', admin_my_access() IS NULL, NULL);
  BEGIN
    PERFORM admin_kpis(now() - interval '7 days', now(), now() - interval '14 days', now() - interval '7 days');
    INSERT INTO rbac_result VALUES ('customer_no_kpis', false, 'returned');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO rbac_result VALUES ('customer_no_kpis', true, SQLERRM);
  END;
  BEGIN
    PERFORM admin_finance_report(now() - interval '30 days', now(), 'day', 'Africa/Cairo');
    INSERT INTO rbac_result VALUES ('customer_no_finance', false, 'returned');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO rbac_result VALUES ('customer_no_finance', true, SQLERRM);
  END;
  UPDATE products SET price = 1 WHERE id = 'rbac-p';
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO rbac_result VALUES ('customer_cannot_edit_products', n = 0, n || ' rows');
  UPDATE product_inventory SET stock_quantity = 999 WHERE product_id = 'rbac-p';
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO rbac_result VALUES ('customer_cannot_edit_stock', n = 0, n || ' rows');
  SELECT count(*) INTO n FROM orders;
  INSERT INTO rbac_result VALUES ('customer_sees_own_order_only', n = 1, n || ' orders visible');
  UPDATE orders SET payment_status = 'paid';
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO rbac_result VALUES ('customer_cannot_mark_paid', n = 0, n || ' rows');
  SELECT count(*) INTO n FROM admin_activity_log;
  INSERT INTO rbac_result VALUES ('customer_no_audit_log', n = 0, n || ' rows');
  SELECT count(*) INTO n FROM product_costs;
  INSERT INTO rbac_result VALUES ('customer_no_costs', n = 0, n || ' rows');
  SELECT count(*) INTO n FROM customers WHERE id <> auth.uid();
  INSERT INTO rbac_result VALUES ('customer_no_other_customers', n = 0, n || ' rows');
  BEGIN
    INSERT INTO admin_activity_log (user_email, action) VALUES ('x', 'forged');
    INSERT INTO rbac_result VALUES ('customer_cannot_forge_audit', false, 'inserted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO rbac_result VALUES ('customer_cannot_forge_audit', true, SQLERRM);
  END;
END $$;

-- Super admin: team management with guard rails.
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
DO $$
BEGIN
  PERFORM admin_add_member('rbac-new@example.test', 'marketing_manager', 'New Marketer');
  INSERT INTO rbac_result VALUES ('super_adds_member',
    EXISTS (SELECT 1 FROM admin_list_team() WHERE email = 'rbac-new@example.test' AND role = 'marketing_manager'), NULL);
  BEGIN
    PERFORM admin_update_member('a0000000-0000-4000-8000-000000000001', 'analyst', NULL);
    INSERT INTO rbac_result VALUES ('last_super_admin_kept', false, 'demoted');
  EXCEPTION WHEN raise_exception THEN
    INSERT INTO rbac_result VALUES ('last_super_admin_kept', true, SQLERRM);
  END;
  PERFORM admin_save_role('analyst', 'Analyst', '', ARRAY['dashboard.view', 'analytics.view']);
  INSERT INTO rbac_result VALUES ('role_permissions_edited',
    (SELECT count(*) FROM admin_role_permissions WHERE role_key = 'analyst') = 2, NULL);
END $$;
RESET ROLE;

-- Audit log is append-only, even for the table owner.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM admin_activity_log WHERE action = 'team.role_permissions_changed') THEN
    RAISE EXCEPTION 'FAIL: role permission change not audited';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM admin_activity_log WHERE action = 'inventory.adjusted'
                 AND user_email = 'rbac-inventory@example.test' AND metadata->>'reason' = 'restock') THEN
    RAISE EXCEPTION 'FAIL: inventory adjustment not audited with its reason';
  END IF;
  BEGIN
    UPDATE admin_activity_log SET action = 'tampered';
    RAISE EXCEPTION 'FAIL: audit log row was updated';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM admin_activity_log;
    RAISE EXCEPTION 'FAIL: audit log row was deleted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM rbac_result LOOP
    IF NOT r.ok THEN
      RAISE EXCEPTION 'FAIL: % (%)', r.check_name, r.detail;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM rbac_result) <> 32 THEN
    RAISE EXCEPTION 'FAIL: expected 32 RBAC checks, got %', (SELECT count(*) FROM rbac_result);
  END IF;
END $$;

ROLLBACK;
\echo 'admin_rbac: OK'
