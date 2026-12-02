-- Migration 063: Restore checkout reliability (forward-only, idempotent)
-- Date: 2026-12-02
--
-- WHY: main's migration 036 defines place_order() with
--   jsonb_agg(jsonb_build_object(..., MAX(color), SUM(qty), ...))
-- which PostgreSQL rejects at runtime ("aggregate function calls cannot be
-- nested"). On any database whose newest place_order is the 036 version,
-- EVERY checkout fails. The fix existed on branch fix/checkout-reliability
-- (its migration 054, 2026-11-13) but never reached main, whose history was
-- rebuilt afterwards and reused the numbers 054-061 for different files.
--
-- This migration re-applies those reviewed definitions under a new number so
-- it runs regardless of which 054-061 a database already recorded:
--   * place_order: valid duplicate-line merge, per-customer/email advisory
--     lock (COD cap cannot be raced), rounding for % discounts, sequential
--     collision-checked order numbers instead of 6 random digits.
--   * place_order_with_idempotency: advisory lock on the key so two
--     concurrent submits cannot both create an order; keys stay bound to
--     their order permanently and to the same customer/email.
--   * lookup_guest_order: requires a >= 32 char token (062 let a guest_orders
--     row with no token match ANY token), resolves digest() from the
--     extensions schema (062 used search_path=public, where Supabase does not
--     install pgcrypto, so every guest lookup errored).
--   * log_admin_activity: 045's trigger read NEW.order_id on tables without
--     that column and failed admin writes; 061 then dropped the triggers and
--     with them the audit trail. Recreated with a schema-agnostic id lookup.
--
-- Rollback: re-run the previous definitions from 036 / 018 / 042 / 045
-- (not recommended: 036 cannot place orders). No data is changed.

CREATE SEQUENCE IF NOT EXISTS public.order_number_seq MINVALUE 100000 MAXVALUE 999999 NO CYCLE;
REVOKE ALL ON SEQUENCE public.order_number_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.order_number_seq TO service_role;

CREATE OR REPLACE FUNCTION place_order(
  p_customer_id UUID,
  p_email TEXT,
  p_first_name TEXT,
  p_last_name TEXT,
  p_phone TEXT,
  p_address TEXT,
  p_city TEXT,
  p_governorate TEXT,
  p_postal_code TEXT,
  p_delivery_method TEXT,
  p_payment_provider TEXT,
  p_discount_code TEXT,
  p_items JSONB
)
RETURNS orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_product products%ROWTYPE;
  v_inventory product_inventory%ROWTYPE;
  v_line_price INTEGER;
  v_subtotal INTEGER := 0;
  v_shipping INTEGER;
  v_discount_amount INTEGER := 0;
  v_discount discount_codes%ROWTYPE;
  v_total INTEGER;
  v_order orders;
  v_order_number TEXT;
  v_open_cod_orders INTEGER;
  v_cod_open_order_cap CONSTANT INTEGER := 3;
  v_qty INTEGER;
  v_merged_items JSONB;
BEGIN
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cart is empty' USING ERRCODE = 'P0001';
  END IF;

  IF p_delivery_method NOT IN ('standard', 'express') THEN
    RAISE EXCEPTION 'Invalid delivery method' USING ERRCODE = 'P0001';
  END IF;

  IF p_payment_provider <> 'cod' THEN
    RAISE EXCEPTION 'Invalid payment method' USING ERRCODE = 'P0001';
  END IF;

  -- Merge duplicate (product_id, size) lines so the per-item qty cap cannot be
  -- bypassed by splitting one product across multiple JSON elements.
  SELECT COALESCE(jsonb_agg(line ORDER BY product_id, size), '[]'::jsonb)
  INTO v_merged_items
  FROM (
    SELECT product_id, size, jsonb_build_object(
      'product_id', product_id, 'size', size, 'color', MAX(color),
      'quantity', SUM(qty), 'image', MAX(image)
    ) AS line
    FROM (
      SELECT elem->>'product_id' AS product_id, elem->>'size' AS size,
        COALESCE(elem->>'color', '') AS color,
        COALESCE(elem->>'image', '') AS image,
        (elem->>'quantity')::INTEGER AS qty
      FROM jsonb_array_elements(p_items) AS elem
    ) AS lines
    GROUP BY product_id, size
  ) AS merged;

  -- Serialize the per-customer/email COD cap as well as inventory changes.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    COALESCE(p_customer_id::text, lower(trim(p_email))), 0));

  -- ---- Cash on Delivery abuse guard ----
  IF p_customer_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_open_cod_orders
      FROM orders
      WHERE customer_id = p_customer_id
        AND payment_provider = 'cod'
        AND payment_status = 'pending'
        AND status IN ('placed', 'processing');

    IF v_open_cod_orders >= v_cod_open_order_cap THEN
      RAISE EXCEPTION 'You have % unpaid Cash on Delivery orders already. Please wait for one to be delivered (or contact us) before placing another.', v_open_cod_orders
        USING ERRCODE = 'P0001';
    END IF;
  ELSIF p_email IS NOT NULL AND length(trim(p_email)) > 0 THEN
    -- Guests: same cap keyed by email so one inbox cannot stack COD orders.
    SELECT COUNT(*) INTO v_open_cod_orders
      FROM orders
      WHERE lower(email) = lower(trim(p_email))
        AND customer_id IS NULL
        AND payment_provider = 'cod'
        AND payment_status = 'pending'
        AND status IN ('placed', 'processing');

    IF v_open_cod_orders >= v_cod_open_order_cap THEN
      RAISE EXCEPTION 'There are already % unpaid Cash on Delivery orders for this email. Please wait for one to be delivered (or contact us) before placing another.', v_open_cod_orders
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- ---- Validate & price every merged line against the DB, locking inventory rows
  -- (rows already ordered by product_id, size — consistent lock order)
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_merged_items)
  LOOP
    v_qty := (v_item->>'quantity')::INTEGER;
    IF v_qty IS NULL OR v_qty < 1 OR v_qty > 10 THEN
      RAISE EXCEPTION 'Maximum quantity per item is 10' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_product FROM products
      WHERE id = (v_item->>'product_id') AND is_active IS DISTINCT FROM FALSE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product % is no longer available', (v_item->>'product_id') USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_inventory FROM product_inventory
      WHERE product_id = (v_item->>'product_id') AND size = (v_item->>'size')
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION '% is not available in size %', v_product.name, (v_item->>'size') USING ERRCODE = 'P0001';
    END IF;

    IF NOT v_inventory.in_stock OR v_inventory.stock_quantity < v_qty THEN
      RAISE EXCEPTION '% (size %) only has % in stock', v_product.name, (v_item->>'size'), v_inventory.stock_quantity
        USING ERRCODE = 'P0001';
    END IF;

    v_line_price := v_product.price * v_qty;
    v_subtotal := v_subtotal + v_line_price;

    UPDATE product_inventory
      SET stock_quantity = stock_quantity - v_qty,
          in_stock = (stock_quantity - v_qty) > 0
      WHERE id = v_inventory.id;
  END LOOP;

  -- ---- Shipping (parity with src/lib/checkout.ts: free at >= 2000)
  v_shipping := CASE
    WHEN p_delivery_method = 'express' THEN 200
    WHEN v_subtotal >= 2000 THEN 0
    ELSE 100
  END;

  -- ---- Discount code: fail loudly when a code was supplied but cannot apply
  IF p_discount_code IS NOT NULL AND length(trim(p_discount_code)) > 0 THEN
    SELECT * INTO v_discount FROM discount_codes
      WHERE code = upper(trim(p_discount_code))
        AND is_active = true
        AND valid_from <= NOW()
        AND (valid_until IS NULL OR valid_until > NOW())
        AND (usage_limit IS NULL OR usage_count < usage_limit)
      FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Invalid or expired discount code' USING ERRCODE = 'P0001';
    END IF;

    IF v_discount.minimum_purchase IS NOT NULL AND v_subtotal < v_discount.minimum_purchase THEN
      RAISE EXCEPTION 'Discount code requires a minimum purchase of % EGP', v_discount.minimum_purchase
        USING ERRCODE = 'P0001';
    END IF;

    v_discount_amount := CASE
      WHEN v_discount.discount_type = 'percentage' THEN ROUND(v_subtotal::numeric * v_discount.discount_value / 100)::integer
      ELSE LEAST(v_discount.discount_value, v_subtotal)
    END;
    UPDATE discount_codes SET usage_count = usage_count + 1 WHERE id = v_discount.id;
  END IF;

  v_total := GREATEST(v_subtotal + v_shipping - v_discount_amount, 0);

  -- ---- Create the order
  LOOP
    v_order_number := 'NRV-' || nextval('public.order_number_seq')::text;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM orders WHERE order_number = v_order_number);
  END LOOP;

  INSERT INTO orders (
    order_number, customer_id, email, first_name, last_name, phone,
    address, city, governorate, postal_code,
    subtotal, shipping_cost, discount_amount, total,
    delivery_method, status, payment_status, payment_provider
  ) VALUES (
    v_order_number, p_customer_id, p_email, p_first_name, p_last_name, p_phone,
    p_address, p_city, p_governorate, p_postal_code,
    v_subtotal, v_shipping, v_discount_amount, v_total,
    p_delivery_method,
    'placed',
    'pending',
    'cod'
  )
  RETURNING * INTO v_order;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_merged_items)
  LOOP
    SELECT * INTO v_product FROM products WHERE id = (v_item->>'product_id');
    INSERT INTO order_items (
      order_id, product_id, product_name, product_slug, color, size, image,
      price, quantity, subtotal
    ) VALUES (
      v_order.id, v_product.id, v_product.name, v_product.slug,
      v_item->>'color', v_item->>'size', COALESCE(v_item->>'image', ''),
      v_product.price, (v_item->>'quantity')::INTEGER,
      v_product.price * (v_item->>'quantity')::INTEGER
    );
  END LOOP;

  RETURN v_order;
END;
$$;

-- Only the service_role edge path may execute place_order. authenticated must
-- never receive this: p_customer_id is a plain parameter (not auth.uid()), so
-- a signed-in user could otherwise place orders attributed to other customers
-- while bypassing edge rate limits, sanitization, and idempotency.
REVOKE ALL ON FUNCTION place_order(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION place_order(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO service_role;

COMMENT ON FUNCTION place_order IS
  'Atomic COD order placement (service_role only). Server re-prices from products.price, locks inventory, merges duplicate lines before the max-10-per-item cap, free shipping at subtotal >= 2000 EGP, guest+customer COD open-order cap of 3, and a supplied discount code must validate or the order is rejected.';

CREATE OR REPLACE FUNCTION place_order_with_idempotency(
  p_customer_id UUID,
  p_email TEXT,
  p_first_name TEXT,
  p_last_name TEXT,
  p_phone TEXT,
  p_address TEXT,
  p_city TEXT,
  p_governorate TEXT,
  p_postal_code TEXT,
  p_delivery_method TEXT,
  p_payment_provider TEXT,
  p_discount_code TEXT,
  p_items JSONB,
  p_idempotency_key TEXT
)
RETURNS TABLE (order_id UUID, order_number TEXT, total INTEGER, is_duplicate BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing_order_id UUID;
  v_order orders;
  v_result_order_id UUID;
  v_result_order_number TEXT;
  v_result_total INTEGER;
BEGIN
  -- Validate idempotency key
  IF p_idempotency_key IS NULL OR trim(p_idempotency_key) = '' THEN
    RAISE EXCEPTION 'Idempotency key is required' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_idempotency_key, 1));

  -- Keys remain bound to their order permanently, including after cleanup.
  SELECT o.id INTO v_existing_order_id FROM orders o
    WHERE o.idempotency_key = p_idempotency_key
    LIMIT 1;

  IF v_existing_order_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM orders o WHERE o.id = v_existing_order_id
      AND o.customer_id IS NOT DISTINCT FROM p_customer_id AND lower(o.email) = lower(p_email)) THEN
      RAISE EXCEPTION 'Checkout attempt belongs to a different customer';
    END IF;
    -- Return the existing order (duplicate request)
    SELECT o.id, o.order_number, o.total INTO v_result_order_id, v_result_order_number, v_result_total
      FROM orders o WHERE o.id = v_existing_order_id;

    RETURN QUERY SELECT v_result_order_id, v_result_order_number, v_result_total, true;
    RETURN;
  END IF;

  -- Process the order (existing place_order logic)
  SELECT * INTO v_order FROM place_order(
    p_customer_id, p_email, p_first_name, p_last_name, p_phone,
    p_address, p_city, p_governorate, p_postal_code,
    p_delivery_method, p_payment_provider, p_discount_code, p_items
  );

  -- Record idempotency key
  INSERT INTO order_idempotency (idempotency_key, order_id)
    VALUES (p_idempotency_key, v_order.id)
    ON CONFLICT (idempotency_key) DO NOTHING;

  -- Also store idempotency_key on the order itself (for audit)
  UPDATE orders SET idempotency_key = p_idempotency_key WHERE id = v_order.id;

  RETURN QUERY SELECT v_order.id, v_order.order_number, v_order.total, false;
END;
$$;

REVOKE ALL ON FUNCTION place_order_with_idempotency FROM PUBLIC;
GRANT EXECUTE ON FUNCTION place_order_with_idempotency TO service_role;


CREATE OR REPLACE FUNCTION lookup_guest_order(p_email TEXT, p_order_number TEXT, p_token TEXT)
RETURNS TABLE (order_id UUID, order_number TEXT, status TEXT, total INTEGER, created_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_guest guest_orders%ROWTYPE;
  v_order orders%ROWTYPE;
  v_token_hash TEXT;
  v_token_match BOOLEAN := FALSE;
BEGIN
  -- Rate-limiting is enforced in the edge function, not here.

  SELECT * INTO v_guest FROM guest_orders g
    WHERE lower(g.email) = lower(trim(p_email))
      AND g.order_number = upper(trim(p_order_number))
    LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Require possession of a high-entropy token; no email-only fallback.
  IF p_token IS NULL OR length(p_token) < 32 THEN RETURN; END IF;
  IF v_guest.token_hash IS NOT NULL THEN
    IF encode(digest(p_token, 'sha256'), 'hex') <> v_guest.token_hash THEN RETURN; END IF;
  ELSIF v_guest.verification_token IS NOT NULL THEN
    IF p_token <> v_guest.verification_token THEN RETURN; END IF;
  ELSE
    RETURN;
  END IF;

  IF v_guest.expires_at IS NOT NULL AND v_guest.expires_at < NOW() THEN
    RETURN;
  END IF;

  IF v_guest.order_id IS NOT NULL THEN
    SELECT * INTO v_order FROM orders WHERE id = v_guest.order_id;
    IF FOUND THEN
      RETURN QUERY SELECT v_order.id, v_order.order_number, v_order.status, v_order.total, v_order.created_at;
      RETURN;
    END IF;
  END IF;

  RETURN QUERY SELECT v_guest.id, v_guest.order_number, 'placed'::TEXT, 0, v_guest.created_at;
END;
$$;

-- Revoke and grant permissions
REVOKE ALL ON FUNCTION lookup_guest_order(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION lookup_guest_order(TEXT, TEXT, TEXT) TO service_role;


-- ---------------------------------------------------------------------------
-- Admin audit trail (fixed 045 trigger; 061 dropped it)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION log_admin_activity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_user_email TEXT;
  v_old JSONB := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) END;
  v_new JSONB := CASE WHEN TG_OP IN ('UPDATE', 'INSERT') THEN to_jsonb(NEW) END;
  v_row JSONB := COALESCE(v_new, v_old);
BEGIN
  IF v_user_id IS NOT NULL AND EXISTS (SELECT 1 FROM admin_users WHERE user_id = v_user_id) THEN
    SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id;
    INSERT INTO admin_activity_log (
      user_id, user_email, action, resource_type, resource_id, old_value, new_value
    ) VALUES (
      v_user_id, COALESCE(v_user_email, 'unknown'), TG_OP, TG_TABLE_NAME,
      COALESCE(v_row->>'id', v_row->>'order_id', v_row->>'user_id'),
      v_old, v_new
    );
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION log_admin_activity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_log_admin_activity ON orders;
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON admin_users;
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON product_inventory;
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON products;
CREATE TRIGGER trigger_log_admin_activity AFTER INSERT OR UPDATE OR DELETE ON orders
  FOR EACH ROW EXECUTE FUNCTION log_admin_activity();
CREATE TRIGGER trigger_log_admin_activity AFTER INSERT OR UPDATE OR DELETE ON admin_users
  FOR EACH ROW EXECUTE FUNCTION log_admin_activity();
CREATE TRIGGER trigger_log_admin_activity AFTER INSERT OR UPDATE OR DELETE ON product_inventory
  FOR EACH ROW EXECUTE FUNCTION log_admin_activity();
CREATE TRIGGER trigger_log_admin_activity AFTER INSERT OR UPDATE OR DELETE ON products
  FOR EACH ROW EXECUTE FUNCTION log_admin_activity();

-- ---------------------------------------------------------------------------
-- merge_guest_cart: cap merged quantities at 10 (checkout's per-line limit).
-- Summing without a cap let a signed-in cart reach 11+ after a guest merge,
-- which the bag displayed but checkout then rejected. Bad lines are skipped.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION merge_guest_cart(p_items JSONB)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer_id UUID := auth.uid();
  v_cart_id UUID;
  v_item JSONB;
  v_qty INTEGER;
BEGIN
  IF v_customer_id IS NULL THEN
    RAISE EXCEPTION 'Not signed in' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO carts (customer_id) VALUES (v_customer_id)
    ON CONFLICT (customer_id) DO NOTHING;
  SELECT id INTO v_cart_id FROM carts WHERE customer_id = v_customer_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb))
  LOOP
    v_qty := LEAST(10, GREATEST(0, COALESCE((v_item->>'quantity')::INTEGER, 0)));
    CONTINUE WHEN v_qty = 0 OR NOT EXISTS (
      SELECT 1 FROM products WHERE id = v_item->>'productId' AND is_active IS DISTINCT FROM FALSE);
    INSERT INTO cart_items (cart_id, product_id, color, size, quantity)
    VALUES (v_cart_id, v_item->>'productId', COALESCE(v_item->>'color', ''), v_item->>'size', v_qty)
    ON CONFLICT (cart_id, product_id, color, size)
    DO UPDATE SET quantity = LEAST(10, cart_items.quantity + EXCLUDED.quantity);
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION merge_guest_cart(JSONB) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION merge_guest_cart(JSONB) TO authenticated;
