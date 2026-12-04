-- Migration 077: order operations, verified payments and refunds, discount
-- restrictions, internal notes.
--
--   * Discount codes can be restricted to products or categories. The
--     discount applies to the eligible lines only; place_order and the new
--     validate_cart_discount() share compute_discount_amount() so the cart
--     preview and the charged total cannot drift. Orders record the code.
--   * Payments: COD cash is collected by the courier on delivery, so the
--     delivery confirmation records a 'captured' payment_attempts row and
--     sets payment_status = 'paid'. There is no "mark as paid" action
--     anywhere; payment_status is derived from payment records only.
--     Cancelling an unpaid order voids it ('failed' when it had shipped).
--   * Refunds: created as 'pending' against the collected amount, completed
--     only with a verification reference (bank / wallet / InstaPay
--     transaction id) recorded with the verifying admin. An order can only
--     become 'refunded' once verified refunds cover what was collected.
--   * Returns: rejection requires a reason; completing a return requires the
--     verified refund first. Admin notes are append-only.
--   * Every stock change made by checkout / cancellation / refund is tagged
--     in the inventory ledger (migration 076) with its order.

-- ---------------------------------------------------------------------------
-- 1. Discount restrictions and attribution
-- ---------------------------------------------------------------------------
ALTER TABLE public.discount_codes
  ADD COLUMN IF NOT EXISTS applies_to text NOT NULL DEFAULT 'all',
  ADD COLUMN IF NOT EXISTS product_ids text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS categories text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS campaign text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'discount_codes_applies_to_check') THEN
    ALTER TABLE public.discount_codes
      ADD CONSTRAINT discount_codes_applies_to_check CHECK (
        (applies_to = 'all')
        OR (applies_to = 'products' AND cardinality(product_ids) > 0)
        OR (applies_to = 'categories' AND cardinality(categories) > 0)),
      ADD CONSTRAINT discount_codes_campaign_len CHECK (campaign IS NULL OR char_length(campaign) <= 60),
      ADD CONSTRAINT discount_codes_value_positive CHECK (discount_value > 0) NOT VALID;
  END IF;
END $$;

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS discount_code text;
CREATE INDEX IF NOT EXISTS idx_orders_placed_at ON public.orders (placed_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_placed ON public.orders (status, placed_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_email_lower ON public.orders (lower(email));
CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON public.orders (payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_discount_code ON public.orders (discount_code) WHERE discount_code IS NOT NULL;
-- order_items (product_id), payment_attempts (order_id) and refunds (order_id)
-- are already indexed (migrations 001 / 013).

CREATE OR REPLACE FUNCTION public.compute_discount_amount(p_type text, p_value integer, p_eligible integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_eligible IS NULL OR p_eligible <= 0 THEN 0
    WHEN p_type = 'percentage' THEN LEAST(ROUND(p_eligible::numeric * p_value / 100)::integer, p_eligible)
    ELSE LEAST(p_value, p_eligible)
  END;
$$;

CREATE OR REPLACE FUNCTION public.discount_line_eligible(p_code discount_codes, p_product_id text, p_category text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_code.applies_to
    WHEN 'products' THEN p_product_id = ANY (p_code.product_ids)
    WHEN 'categories' THEN p_category = ANY (p_code.categories)
    ELSE true
  END;
$$;

-- Storefront preview: prices every line from the database.
-- p_items: [{"product_id": "...", "quantity": 2}, ...]
CREATE OR REPLACE FUNCTION public.validate_cart_discount(p_code text, p_items jsonb)
RETURNS TABLE (valid boolean, discount_type text, discount_value integer, discount_amount integer,
  minimum_purchase integer, message text, applies_to text, eligible_subtotal integer, subtotal integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code discount_codes%ROWTYPE;
  v_subtotal integer := 0;
  v_eligible integer := 0;
BEGIN
  IF p_code IS NULL OR trim(p_code) = '' THEN
    RETURN QUERY SELECT false, NULL::text, NULL::integer, 0, NULL::integer, 'No discount code provided'::text, NULL::text, 0, 0;
    RETURN;
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0
     OR jsonb_array_length(p_items) > 50 THEN
    RETURN QUERY SELECT false, NULL::text, NULL::integer, 0, NULL::integer, 'Your cart is empty'::text, NULL::text, 0, 0;
    RETURN;
  END IF;

  SELECT * INTO v_code FROM discount_codes WHERE upper(trim(code)) = upper(trim(p_code));
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, NULL::text, NULL::integer, 0, NULL::integer, 'Invalid discount code'::text, NULL::text, 0, 0;
    RETURN;
  END IF;

  SELECT COALESCE(sum(p.price * LEAST(GREATEST((i->>'quantity')::integer, 0), 10)), 0)::integer,
         COALESCE(sum(p.price * LEAST(GREATEST((i->>'quantity')::integer, 0), 10))
           FILTER (WHERE discount_line_eligible(v_code, p.id, p.category)), 0)::integer
  INTO v_subtotal, v_eligible
  FROM jsonb_array_elements(p_items) i
  JOIN products p ON p.id = i->>'product_id' AND p.is_active;

  IF NOT v_code.is_active THEN
    RETURN QUERY SELECT false, v_code.discount_type, v_code.discount_value, 0, v_code.minimum_purchase, 'Discount code is no longer active'::text, v_code.applies_to, v_eligible, v_subtotal;
  ELSIF v_code.valid_until IS NOT NULL AND v_code.valid_until < now() THEN
    RETURN QUERY SELECT false, v_code.discount_type, v_code.discount_value, 0, v_code.minimum_purchase, 'Discount code has expired'::text, v_code.applies_to, v_eligible, v_subtotal;
  ELSIF v_code.valid_from IS NOT NULL AND v_code.valid_from > now() THEN
    RETURN QUERY SELECT false, v_code.discount_type, v_code.discount_value, 0, v_code.minimum_purchase, 'Discount code is not yet active'::text, v_code.applies_to, v_eligible, v_subtotal;
  ELSIF v_code.usage_limit IS NOT NULL AND v_code.usage_count >= v_code.usage_limit THEN
    RETURN QUERY SELECT false, v_code.discount_type, v_code.discount_value, 0, v_code.minimum_purchase, 'Discount code usage limit reached'::text, v_code.applies_to, v_eligible, v_subtotal;
  ELSIF v_code.minimum_purchase IS NOT NULL AND v_subtotal < v_code.minimum_purchase THEN
    RETURN QUERY SELECT false, v_code.discount_type, v_code.discount_value, 0, v_code.minimum_purchase,
      ('Minimum purchase of EGP ' || v_code.minimum_purchase || ' required')::text, v_code.applies_to, v_eligible, v_subtotal;
  ELSIF v_eligible = 0 THEN
    RETURN QUERY SELECT false, v_code.discount_type, v_code.discount_value, 0, v_code.minimum_purchase,
      'This code does not apply to the items in your cart'::text, v_code.applies_to, v_eligible, v_subtotal;
  ELSE
    RETURN QUERY SELECT true, v_code.discount_type, v_code.discount_value,
      compute_discount_amount(v_code.discount_type, v_code.discount_value, v_eligible),
      v_code.minimum_purchase,
      CASE WHEN v_code.applies_to = 'all' THEN 'Discount applied' ELSE 'Discount applied to eligible items' END::text,
      v_code.applies_to, v_eligible, v_subtotal;
  END IF;
END;
$$;

-- Legacy subtotal-only validator: unchanged contract; restricted codes need
-- the cart lines, so they ask the (stale) client to refresh. Rounds like
-- place_order (it used to truncate).
CREATE OR REPLACE FUNCTION public.validate_discount_code(p_code text, p_subtotal integer)
RETURNS TABLE (valid boolean, discount_type text, discount_value integer, discount_amount integer,
  minimum_purchase integer, message text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code discount_codes%ROWTYPE;
BEGIN
  IF p_code IS NULL OR trim(p_code) = '' THEN
    RETURN QUERY SELECT false, NULL::text, NULL::integer, 0, NULL::integer, 'No discount code provided'::text;
    RETURN;
  END IF;
  SELECT * INTO v_code FROM discount_codes WHERE upper(trim(code)) = upper(trim(p_code));
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, NULL::text, NULL::integer, 0, NULL::integer, 'Invalid discount code'::text;
  ELSIF NOT v_code.is_active THEN
    RETURN QUERY SELECT false, v_code.discount_type, v_code.discount_value, 0, v_code.minimum_purchase, 'Discount code is no longer active'::text;
  ELSIF v_code.valid_until IS NOT NULL AND v_code.valid_until < now() THEN
    RETURN QUERY SELECT false, v_code.discount_type, v_code.discount_value, 0, v_code.minimum_purchase, 'Discount code has expired'::text;
  ELSIF v_code.valid_from IS NOT NULL AND v_code.valid_from > now() THEN
    RETURN QUERY SELECT false, v_code.discount_type, v_code.discount_value, 0, v_code.minimum_purchase, 'Discount code is not yet active'::text;
  ELSIF v_code.usage_limit IS NOT NULL AND v_code.usage_count >= v_code.usage_limit THEN
    RETURN QUERY SELECT false, v_code.discount_type, v_code.discount_value, 0, v_code.minimum_purchase, 'Discount code usage limit reached'::text;
  ELSIF v_code.minimum_purchase IS NOT NULL AND p_subtotal < v_code.minimum_purchase THEN
    RETURN QUERY SELECT false, v_code.discount_type, v_code.discount_value, 0, v_code.minimum_purchase,
      ('Minimum purchase of EGP ' || v_code.minimum_purchase || ' required')::text;
  ELSIF v_code.applies_to <> 'all' THEN
    RETURN QUERY SELECT false, v_code.discount_type, v_code.discount_value, 0, v_code.minimum_purchase,
      'This code applies to selected items only. Refresh the page and apply it again.'::text;
  ELSE
    RETURN QUERY SELECT true, v_code.discount_type, v_code.discount_value,
      compute_discount_amount(v_code.discount_type, v_code.discount_value, p_subtotal),
      v_code.minimum_purchase, 'Discount applied'::text;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. place_order (063 + discount restrictions, order attribution, ledger tags)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.place_order(
  p_customer_id uuid, p_email text, p_first_name text, p_last_name text, p_phone text,
  p_address text, p_city text, p_governorate text, p_postal_code text,
  p_delivery_method text, p_payment_provider text, p_discount_code text, p_items jsonb)
RETURNS orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_id uuid := gen_random_uuid();
  v_item jsonb;
  v_product products%ROWTYPE;
  v_inventory product_inventory%ROWTYPE;
  v_subtotal integer := 0;
  v_eligible integer := 0;
  v_shipping integer;
  v_discount_amount integer := 0;
  v_discount discount_codes%ROWTYPE;
  v_total integer;
  v_order orders;
  v_order_number text;
  v_open_cod_orders integer;
  v_cod_open_order_cap CONSTANT integer := 3;
  v_qty integer;
  v_merged_items jsonb;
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

  SELECT COALESCE(jsonb_agg(line ORDER BY product_id, size), '[]'::jsonb)
  INTO v_merged_items
  FROM (
    SELECT product_id, size, jsonb_build_object(
      'product_id', product_id, 'size', size, 'color', MAX(color),
      'quantity', SUM(qty), 'image', MAX(image)) AS line
    FROM (
      SELECT elem->>'product_id' AS product_id, elem->>'size' AS size,
        COALESCE(elem->>'color', '') AS color, COALESCE(elem->>'image', '') AS image,
        (elem->>'quantity')::integer AS qty
      FROM jsonb_array_elements(p_items) AS elem
    ) AS lines
    GROUP BY product_id, size
  ) AS merged;

  PERFORM pg_advisory_xact_lock(hashtextextended(COALESCE(p_customer_id::text, lower(trim(p_email))), 0));

  IF p_customer_id IS NOT NULL THEN
    SELECT count(*) INTO v_open_cod_orders FROM orders
    WHERE customer_id = p_customer_id AND payment_provider = 'cod' AND payment_status = 'pending'
      AND status IN ('placed', 'processing');
    IF v_open_cod_orders >= v_cod_open_order_cap THEN
      RAISE EXCEPTION 'You have % unpaid Cash on Delivery orders already. Please wait for one to be delivered (or contact us) before placing another.', v_open_cod_orders
        USING ERRCODE = 'P0001';
    END IF;
  ELSIF p_email IS NOT NULL AND length(trim(p_email)) > 0 THEN
    SELECT count(*) INTO v_open_cod_orders FROM orders
    WHERE lower(email) = lower(trim(p_email)) AND customer_id IS NULL AND payment_provider = 'cod'
      AND payment_status = 'pending' AND status IN ('placed', 'processing');
    IF v_open_cod_orders >= v_cod_open_order_cap THEN
      RAISE EXCEPTION 'There are already % unpaid Cash on Delivery orders for this email. Please wait for one to be delivered (or contact us) before placing another.', v_open_cod_orders
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Ledger context for the stock decrements below.
  PERFORM set_config('nerve.inventory_reason', 'order_placed', true);
  PERFORM set_config('nerve.inventory_order_id', v_order_id::text, true);
  PERFORM set_config('nerve.inventory_note', '', true);

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_merged_items) LOOP
    v_qty := (v_item->>'quantity')::integer;
    IF v_qty IS NULL OR v_qty < 1 OR v_qty > 10 THEN
      RAISE EXCEPTION 'Maximum quantity per item is 10' USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_product FROM products WHERE id = (v_item->>'product_id') AND is_active IS DISTINCT FROM false;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product % is no longer available', (v_item->>'product_id') USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_inventory FROM product_inventory
    WHERE product_id = (v_item->>'product_id') AND size = (v_item->>'size') FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION '% is not available in size %', v_product.name, (v_item->>'size') USING ERRCODE = 'P0001';
    END IF;
    IF NOT v_inventory.in_stock OR v_inventory.stock_quantity < v_qty THEN
      RAISE EXCEPTION '% (size %) only has % in stock', v_product.name, (v_item->>'size'), v_inventory.stock_quantity
        USING ERRCODE = 'P0001';
    END IF;
    v_subtotal := v_subtotal + v_product.price * v_qty;
    UPDATE product_inventory SET stock_quantity = stock_quantity - v_qty, in_stock = (stock_quantity - v_qty) > 0
    WHERE id = v_inventory.id;
  END LOOP;

  v_shipping := CASE WHEN p_delivery_method = 'express' THEN 200 WHEN v_subtotal >= 2000 THEN 0 ELSE 100 END;

  IF p_discount_code IS NOT NULL AND length(trim(p_discount_code)) > 0 THEN
    SELECT * INTO v_discount FROM discount_codes
    WHERE code = upper(trim(p_discount_code)) AND is_active = true AND valid_from <= now()
      AND (valid_until IS NULL OR valid_until > now())
      AND (usage_limit IS NULL OR usage_count < usage_limit)
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Invalid or expired discount code' USING ERRCODE = 'P0001';
    END IF;
    IF v_discount.minimum_purchase IS NOT NULL AND v_subtotal < v_discount.minimum_purchase THEN
      RAISE EXCEPTION 'Discount code requires a minimum purchase of % EGP', v_discount.minimum_purchase USING ERRCODE = 'P0001';
    END IF;
    SELECT COALESCE(sum(p.price * (l->>'quantity')::integer), 0)::integer INTO v_eligible
    FROM jsonb_array_elements(v_merged_items) l JOIN products p ON p.id = l->>'product_id'
    WHERE discount_line_eligible(v_discount, p.id, p.category);
    IF v_eligible = 0 THEN
      RAISE EXCEPTION 'Discount code % does not apply to the items in your cart', v_discount.code USING ERRCODE = 'P0001';
    END IF;
    v_discount_amount := compute_discount_amount(v_discount.discount_type, v_discount.discount_value, v_eligible);
    UPDATE discount_codes SET usage_count = usage_count + 1 WHERE id = v_discount.id;
  END IF;

  v_total := GREATEST(v_subtotal + v_shipping - v_discount_amount, 0);

  LOOP
    v_order_number := 'NRV-' || nextval('public.order_number_seq')::text;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM orders WHERE order_number = v_order_number);
  END LOOP;

  INSERT INTO orders (id, order_number, customer_id, email, first_name, last_name, phone,
    address, city, governorate, postal_code, subtotal, shipping_cost, discount_amount, total,
    delivery_method, status, payment_status, payment_provider, discount_code)
  VALUES (v_order_id, v_order_number, p_customer_id, p_email, p_first_name, p_last_name, p_phone,
    p_address, p_city, p_governorate, p_postal_code, v_subtotal, v_shipping, v_discount_amount, v_total,
    p_delivery_method, 'placed', 'pending', 'cod', v_discount.code)
  RETURNING * INTO v_order;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_merged_items) LOOP
    SELECT * INTO v_product FROM products WHERE id = (v_item->>'product_id');
    INSERT INTO order_items (order_id, product_id, product_name, product_slug, color, size, image,
      price, quantity, subtotal)
    VALUES (v_order.id, v_product.id, v_product.name, v_product.slug, v_item->>'color', v_item->>'size',
      COALESCE(v_item->>'image', ''), v_product.price, (v_item->>'quantity')::integer,
      v_product.price * (v_item->>'quantity')::integer);
  END LOOP;

  PERFORM set_config('nerve.inventory_reason', '', true);
  PERFORM set_config('nerve.inventory_order_id', '', true);
  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.place_order(uuid, text, text, text, text, text, text, text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_order(uuid, text, text, text, text, text, text, text, text, text, text, text, jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Refunds: verification columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.refunds
  ADD COLUMN IF NOT EXISTS method text,
  ADD COLUMN IF NOT EXISTS return_request_id uuid REFERENCES public.order_return_requests(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_by uuid,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_note text,
  ADD COLUMN IF NOT EXISTS failure_reason text;
CREATE INDEX IF NOT EXISTS idx_refunds_return_request
  ON public.refunds (return_request_id) WHERE return_request_id IS NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refunds_method_check') THEN
    ALTER TABLE public.refunds
      ADD CONSTRAINT refunds_method_check CHECK (method IS NULL OR method IN
        ('cash', 'bank_transfer', 'instapay', 'mobile_wallet', 'card', 'other')),
      ADD CONSTRAINT refunds_completed_verified CHECK (status <> 'completed'
        OR (provider_refund_id IS NOT NULL AND verified_at IS NOT NULL)) NOT VALID;
  END IF;
END $$;

ALTER TABLE public.order_return_requests ADD COLUMN IF NOT EXISTS resolution_note text
  CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 1000);

-- Amount actually collected for an order (captured payment records).
CREATE OR REPLACE FUNCTION public.order_amount_paid(p_order_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(sum(amount), 0)::integer FROM payment_attempts
  WHERE order_id = p_order_id AND status IN ('captured', 'partially_refunded', 'refunded');
$$;

-- ---------------------------------------------------------------------------
-- 4. update_order_status: payments derived from delivery, verified refunds
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_order_status(
  p_order_id uuid, p_status text, p_tracking_number text DEFAULT NULL, p_tracking_url text DEFAULT NULL,
  p_reason text DEFAULT NULL, p_changed_by uuid DEFAULT NULL)
RETURNS orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order orders;
  v_item order_items%ROWTYPE;
  v_from_status text;
  v_paid integer;
  v_refunded integer;
  v_payment_status text;
  v_attempt uuid;
BEGIN
  IF p_status NOT IN ('placed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded') THEN
    RAISE EXCEPTION 'Invalid status: %', p_status USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found' USING ERRCODE = 'P0001';
  END IF;
  v_from_status := v_order.status;
  v_payment_status := v_order.payment_status;

  -- Must stay in sync with src/lib/adminOrders.ts (unit-tested).
  IF NOT (
    (v_from_status = 'placed'     AND p_status IN ('processing', 'cancelled')) OR
    (v_from_status = 'processing' AND p_status IN ('shipped', 'cancelled')) OR
    (v_from_status = 'shipped'    AND p_status IN ('delivered', 'cancelled')) OR
    (v_from_status = 'delivered'  AND p_status IN ('refunded')) OR
    (v_from_status = p_status)
  ) THEN
    RAISE EXCEPTION 'Cannot move order from % to %', v_from_status, p_status USING ERRCODE = 'P0001';
  END IF;

  IF p_status = 'refunded' AND v_from_status <> 'refunded' THEN
    v_paid := order_amount_paid(p_order_id);
    SELECT COALESCE(sum(amount), 0)::integer INTO v_refunded FROM refunds
    WHERE order_id = p_order_id AND status = 'completed';
    IF v_paid = 0 OR v_refunded < v_paid THEN
      RAISE EXCEPTION 'Record and verify a refund covering the collected amount (EGP %) before marking this order refunded (verified so far: EGP %)',
        v_paid, v_refunded USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF p_changed_by IS NOT NULL THEN
    PERFORM set_config('nerve.actor_id', p_changed_by::text, true);
  END IF;

  -- Restock once, only on the transition INTO cancelled/refunded.
  IF p_status IN ('cancelled', 'refunded') AND v_from_status NOT IN ('cancelled', 'refunded') THEN
    PERFORM set_config('nerve.inventory_reason', CASE p_status WHEN 'cancelled' THEN 'order_cancelled' ELSE 'order_refunded' END, true);
    PERFORM set_config('nerve.inventory_order_id', p_order_id::text, true);
    FOR v_item IN SELECT * FROM order_items WHERE order_id = p_order_id LOOP
      UPDATE product_inventory SET stock_quantity = stock_quantity + v_item.quantity, in_stock = true
      WHERE product_id = v_item.product_id AND size = v_item.size;
    END LOOP;
    PERFORM set_config('nerve.inventory_reason', '', true);
    PERFORM set_config('nerve.inventory_order_id', '', true);
  END IF;

  -- COD: the courier collects cash on delivery -> record the payment.
  IF p_status = 'delivered' AND v_from_status <> 'delivered' AND v_order.payment_provider = 'cod'
     AND COALESCE(v_payment_status, 'pending') = 'pending' THEN
    INSERT INTO payment_attempts (order_id, provider, amount, currency, status, provider_transaction_id,
      provider_response, idempotency_key)
    VALUES (p_order_id, 'cod', v_order.total, 'EGP', 'captured', NULL,
      jsonb_build_object('source', 'delivery_confirmation', 'confirmed_by', p_changed_by,
        'note', 'Cash collected by courier on delivery'),
      'cod-capture:' || p_order_id::text)
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_attempt;
    v_payment_status := 'paid';
  ELSIF p_status = 'cancelled' AND v_from_status <> 'cancelled' AND COALESCE(v_payment_status, 'pending') = 'pending' THEN
    IF v_from_status = 'shipped' AND v_order.payment_provider = 'cod' THEN
      INSERT INTO payment_attempts (order_id, provider, amount, currency, status, provider_response, idempotency_key)
      VALUES (p_order_id, 'cod', v_order.total, 'EGP', 'failed',
        jsonb_build_object('source', 'cancelled_after_shipping', 'reason', p_reason),
        'cod-failed:' || p_order_id::text)
      ON CONFLICT (idempotency_key) DO NOTHING;
      v_payment_status := 'failed';
    ELSE
      v_payment_status := 'voided';
    END IF;
  END IF;

  UPDATE orders SET
    status = p_status,
    payment_status = CASE WHEN p_status = 'refunded' THEN 'refunded' ELSE v_payment_status END,
    payment_id = COALESCE(v_attempt::text, payment_id),
    paid_at = CASE WHEN v_payment_status = 'paid' AND paid_at IS NULL THEN now() ELSE paid_at END,
    refunded_at = CASE WHEN p_status = 'refunded' AND refunded_at IS NULL THEN now() ELSE refunded_at END,
    fulfillment_status = CASE WHEN p_status IN ('shipped', 'delivered') THEN 'fulfilled' ELSE fulfillment_status END,
    tracking_number = COALESCE(p_tracking_number, tracking_number),
    tracking_url = COALESCE(p_tracking_url, tracking_url),
    shipped_at = CASE WHEN p_status = 'shipped' AND shipped_at IS NULL THEN now() ELSE shipped_at END,
    delivered_at = CASE WHEN p_status = 'delivered' AND delivered_at IS NULL THEN now() ELSE delivered_at END,
    cancelled_at = CASE WHEN p_status = 'cancelled' AND cancelled_at IS NULL THEN now() ELSE cancelled_at END
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  IF v_from_status IS DISTINCT FROM p_status THEN
    INSERT INTO order_status_history (order_id, from_status, to_status, changed_by, reason)
    VALUES (p_order_id, v_from_status, p_status, p_changed_by, p_reason);
    IF p_changed_by IS NOT NULL THEN
      PERFORM admin_audit('order.status_changed', 'orders', p_order_id::text,
        jsonb_build_object('status', v_from_status),
        jsonb_build_object('status', p_status, 'payment_status', v_order.payment_status),
        jsonb_build_object('order_number', v_order.order_number, 'reason', p_reason,
          'tracking_number', p_tracking_number),
        p_changed_by);
    END IF;
  END IF;

  RETURN v_order;
END;
$$;
REVOKE ALL ON FUNCTION public.update_order_status(uuid, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_order_status(uuid, text, text, text, text, uuid) TO service_role;

-- Delivered COD orders from before this migration: the cash was collected
-- at delivery, record it the same way.
INSERT INTO public.payment_attempts (order_id, provider, amount, currency, status, provider_response, idempotency_key, created_at)
SELECT o.id, 'cod', o.total, 'EGP', 'captured',
  jsonb_build_object('source', 'delivery_confirmation', 'note', 'Backfilled from delivered_at (migration 077)'),
  'cod-capture:' || o.id::text, COALESCE(o.delivered_at, o.updated_at)
FROM public.orders o
WHERE o.payment_provider = 'cod' AND o.status IN ('delivered', 'refunded')
  AND COALESCE(o.payment_status, 'pending') IN ('pending', 'refunded')
ON CONFLICT (idempotency_key) DO NOTHING;
UPDATE public.orders SET payment_status = 'paid', paid_at = COALESCE(paid_at, delivered_at, updated_at)
WHERE payment_provider = 'cod' AND status = 'delivered' AND COALESCE(payment_status, 'pending') = 'pending';
UPDATE public.orders SET payment_status = 'voided'
WHERE status = 'cancelled' AND COALESCE(payment_status, 'pending') = 'pending';
UPDATE public.orders SET fulfillment_status = 'fulfilled'
WHERE status IN ('shipped', 'delivered') AND fulfillment_status = 'unfulfilled';

-- ---------------------------------------------------------------------------
-- 5. Refund RPCs (orders.refund)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_create_refund(
  p_order_id uuid, p_amount integer, p_method text, p_reason text, p_return_request_id uuid DEFAULT NULL)
RETURNS refunds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order orders;
  v_paid integer;
  v_committed integer;
  v_refund refunds;
  v_attempt uuid;
BEGIN
  PERFORM admin_require('orders.refund');
  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found' USING ERRCODE = 'P0001';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash', 'bank_transfer', 'instapay', 'mobile_wallet', 'card', 'other') THEN
    RAISE EXCEPTION 'Choose how the money will be returned' USING ERRCODE = 'P0001';
  END IF;
  IF p_reason IS NULL OR char_length(trim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'Enter a refund reason (3-500 characters)' USING ERRCODE = 'P0001';
  END IF;
  v_paid := order_amount_paid(p_order_id);
  IF v_paid = 0 THEN
    RAISE EXCEPTION 'No payment has been collected for order % — cancel it instead of refunding', v_order.order_number
      USING ERRCODE = 'P0001';
  END IF;
  SELECT COALESCE(sum(amount), 0)::integer INTO v_committed FROM refunds
  WHERE order_id = p_order_id AND status IN ('pending', 'processing', 'completed');
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > v_paid - v_committed THEN
    RAISE EXCEPTION 'Refund amount must be between 1 and EGP % (collected EGP %, already refunded or pending EGP %)',
      v_paid - v_committed, v_paid, v_committed USING ERRCODE = 'P0001';
  END IF;
  IF p_return_request_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM order_return_requests WHERE id = p_return_request_id AND order_id = p_order_id) THEN
    RAISE EXCEPTION 'Return request does not belong to this order' USING ERRCODE = 'P0001';
  END IF;
  SELECT id INTO v_attempt FROM payment_attempts
  WHERE order_id = p_order_id AND status IN ('captured', 'partially_refunded') ORDER BY created_at LIMIT 1;

  INSERT INTO refunds (order_id, payment_attempt_id, amount, currency, reason, status, created_by, method, return_request_id)
  VALUES (p_order_id, v_attempt, p_amount, 'EGP', trim(p_reason), 'pending', auth.uid(), p_method, p_return_request_id)
  RETURNING * INTO v_refund;

  PERFORM admin_audit('refund.created', 'refunds', v_refund.id::text, NULL,
    jsonb_build_object('amount', p_amount, 'method', p_method, 'status', 'pending'),
    jsonb_build_object('order_id', p_order_id, 'order_number', v_order.order_number, 'reason', trim(p_reason)));
  RETURN v_refund;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_complete_refund(p_refund_id uuid, p_reference text, p_note text DEFAULT NULL)
RETURNS refunds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_refund refunds;
  v_order orders;
  v_paid integer;
  v_refunded integer;
BEGIN
  PERFORM admin_require('orders.refund');
  SELECT * INTO v_refund FROM refunds WHERE id = p_refund_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Refund not found' USING ERRCODE = 'P0001';
  END IF;
  IF v_refund.status NOT IN ('pending', 'processing') THEN
    RAISE EXCEPTION 'Refund is already %', v_refund.status USING ERRCODE = 'P0001';
  END IF;
  IF p_reference IS NULL OR char_length(trim(p_reference)) NOT BETWEEN 4 AND 120 THEN
    RAISE EXCEPTION 'Enter the transaction reference that proves the money was returned (4-120 characters)'
      USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO v_order FROM orders WHERE id = v_refund.order_id FOR UPDATE;

  UPDATE refunds SET status = 'completed', provider_refund_id = trim(p_reference),
    verified_by = auth.uid(), verified_at = now(), verification_note = NULLIF(trim(p_note), '')
  WHERE id = p_refund_id RETURNING * INTO v_refund;

  v_paid := order_amount_paid(v_order.id);
  SELECT COALESCE(sum(amount), 0)::integer INTO v_refunded FROM refunds
  WHERE order_id = v_order.id AND status = 'completed';

  UPDATE orders SET
    payment_status = CASE WHEN v_refunded >= v_paid THEN 'refunded' ELSE 'partially_refunded' END,
    refunded_at = CASE WHEN v_refunded >= v_paid THEN COALESCE(refunded_at, now()) ELSE refunded_at END
  WHERE id = v_order.id;
  UPDATE payment_attempts SET
    status = CASE WHEN v_refunded >= v_paid THEN 'refunded' ELSE 'partially_refunded' END
  WHERE order_id = v_order.id AND status IN ('captured', 'partially_refunded');

  PERFORM admin_audit('refund.completed', 'refunds', p_refund_id::text,
    jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', 'completed', 'reference', trim(p_reference), 'amount', v_refund.amount),
    jsonb_build_object('order_id', v_order.id, 'order_number', v_order.order_number,
      'refunded_total', v_refunded, 'paid_total', v_paid));
  RETURN v_refund;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_fail_refund(p_refund_id uuid, p_reason text)
RETURNS refunds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_refund refunds;
BEGIN
  PERFORM admin_require('orders.refund');
  IF p_reason IS NULL OR char_length(trim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'Enter why the refund failed or was cancelled (3-500 characters)' USING ERRCODE = 'P0001';
  END IF;
  UPDATE refunds SET status = 'failed', failure_reason = trim(p_reason)
  WHERE id = p_refund_id AND status IN ('pending', 'processing')
  RETURNING * INTO v_refund;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only pending refunds can be marked failed' USING ERRCODE = 'P0001';
  END IF;
  PERFORM admin_audit('refund.failed', 'refunds', p_refund_id::text, jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', 'failed', 'reason', trim(p_reason)),
    jsonb_build_object('order_id', v_refund.order_id));
  RETURN v_refund;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Returns (returns.write)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.resolve_return_request(uuid, text, text);
CREATE OR REPLACE FUNCTION public.resolve_return_request(p_id uuid, p_status text, p_expected_status text, p_note text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request order_return_requests;
  v_paid integer;
  v_refunded integer;
BEGIN
  PERFORM admin_require('returns.write');
  SELECT * INTO v_request FROM order_return_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR v_request.status <> p_expected_status THEN
    RAISE EXCEPTION 'Return changed; refresh and try again' USING ERRCODE = 'P0001';
  END IF;
  IF NOT ((v_request.status = 'pending' AND p_status IN ('approved', 'rejected'))
       OR (v_request.status = 'approved' AND p_status IN ('completed', 'rejected'))) THEN
    RAISE EXCEPTION 'Invalid return transition' USING ERRCODE = 'P0001';
  END IF;
  IF p_status = 'rejected' AND (p_note IS NULL OR char_length(trim(p_note)) < 5) THEN
    RAISE EXCEPTION 'Give the customer a reason for the rejection (5+ characters)' USING ERRCODE = 'P0001';
  END IF;

  IF p_status = 'completed' THEN
    IF v_request.type = 'cancellation' THEN
      PERFORM update_order_status(v_request.order_id, 'cancelled', NULL, NULL,
        COALESCE(NULLIF(trim(p_note), ''), 'Cancellation request completed'), auth.uid());
    ELSE
      v_paid := order_amount_paid(v_request.order_id);
      SELECT COALESCE(sum(amount), 0)::integer INTO v_refunded FROM refunds
      WHERE order_id = v_request.order_id AND status = 'completed';
      IF v_paid > 0 AND v_refunded < v_paid THEN
        RAISE EXCEPTION 'Record and verify the refund (EGP % collected, EGP % verified) before completing this return',
          v_paid, v_refunded USING ERRCODE = 'P0001';
      END IF;
      IF (SELECT status FROM orders WHERE id = v_request.order_id) = 'delivered' AND v_paid > 0 THEN
        PERFORM update_order_status(v_request.order_id, 'refunded', NULL, NULL,
          COALESCE(NULLIF(trim(p_note), ''), 'Return completed'), auth.uid());
      END IF;
    END IF;
  END IF;

  UPDATE order_return_requests SET status = p_status, resolved_by = auth.uid(),
    resolution_note = COALESCE(NULLIF(trim(p_note), ''), resolution_note),
    resolved_at = CASE WHEN p_status IN ('completed', 'rejected') THEN now() ELSE NULL END
  WHERE id = p_id;
  PERFORM admin_audit('return.' || p_status, 'order_return_requests', p_id::text,
    jsonb_build_object('status', v_request.status), jsonb_build_object('status', p_status),
    jsonb_build_object('order_id', v_request.order_id, 'type', v_request.type, 'note', NULLIF(trim(p_note), '')));
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Internal notes (append-only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (entity_type IN ('order', 'customer', 'return', 'product', 'support_ticket')),
  entity_id text NOT NULL CHECK (char_length(entity_id) BETWEEN 1 AND 320),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  author_id uuid,
  author_email text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_notes_entity ON public.admin_notes (entity_type, entity_id, created_at DESC);
ALTER TABLE public.admin_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_notes FROM anon, authenticated;
GRANT SELECT ON public.admin_notes TO authenticated;
DROP POLICY IF EXISTS "Admins read notes for records they can see" ON public.admin_notes;
CREATE POLICY "Admins read notes for records they can see" ON public.admin_notes FOR SELECT TO authenticated
  USING (
    (entity_type = 'order' AND (SELECT public.admin_has_permission('orders.view')))
    OR (entity_type = 'customer' AND (SELECT public.admin_has_permission('customers.view')))
    OR (entity_type = 'return' AND (SELECT public.admin_has_permission('returns.view')))
    OR (entity_type = 'product' AND (SELECT public.admin_has_permission('products.view')))
    OR (entity_type = 'support_ticket' AND (SELECT public.admin_has_permission('support.view'))));
DROP TRIGGER IF EXISTS admin_notes_immutable ON public.admin_notes;
CREATE TRIGGER admin_notes_immutable BEFORE UPDATE OR DELETE ON public.admin_notes
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_mutation();
DROP TRIGGER IF EXISTS admin_notes_no_truncate ON public.admin_notes;
CREATE TRIGGER admin_notes_no_truncate BEFORE TRUNCATE ON public.admin_notes
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_audit_mutation();

CREATE OR REPLACE FUNCTION public.admin_add_note(p_entity_type text, p_entity_id text, p_body text)
RETURNS admin_notes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_note admin_notes;
  v_ok boolean;
BEGIN
  v_ok := CASE p_entity_type
    WHEN 'order' THEN admin_has_permission('orders.write') OR admin_has_permission('returns.write')
    WHEN 'customer' THEN admin_has_permission('customers.write') OR admin_has_permission('support.write')
      OR admin_has_permission('orders.write')
    WHEN 'return' THEN admin_has_permission('returns.write')
    WHEN 'product' THEN admin_has_permission('products.write') OR admin_has_permission('inventory.write')
    WHEN 'support_ticket' THEN admin_has_permission('support.write')
    ELSE false END;
  IF auth.uid() IS NULL OR NOT v_ok THEN
    RAISE EXCEPTION 'Permission denied: you cannot add notes to this record' USING ERRCODE = '42501';
  END IF;
  IF p_body IS NULL OR char_length(trim(p_body)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Notes must be 1-2000 characters' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO admin_notes (entity_type, entity_id, body, author_id, author_email)
  VALUES (p_entity_type, p_entity_id, trim(p_body), auth.uid(), (SELECT email FROM auth.users WHERE id = auth.uid()))
  RETURNING * INTO v_note;
  RETURN v_note;
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. Order detail and work queues
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_order_detail(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order orders;
  v_can_cost boolean := admin_has_permission('finance.view');
  v_paid integer;
  v_committed integer;
  v_refunded integer;
BEGIN
  IF NOT (admin_has_permission('orders.view') OR admin_has_permission('returns.view')) OR auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Permission denied: orders.view required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_order FROM orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  v_paid := order_amount_paid(p_order_id);
  SELECT COALESCE(sum(amount) FILTER (WHERE status IN ('pending', 'processing', 'completed')), 0)::integer,
         COALESCE(sum(amount) FILTER (WHERE status = 'completed'), 0)::integer
  INTO v_committed, v_refunded FROM refunds WHERE order_id = p_order_id;

  RETURN jsonb_build_object(
    'order', to_jsonb(v_order),
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', oi.id, 'product_id', oi.product_id, 'product_name', oi.product_name,
        'product_slug', oi.product_slug, 'color', oi.color, 'size', oi.size, 'image', oi.image,
        'price', oi.price, 'quantity', oi.quantity, 'subtotal', oi.subtotal,
        'sku', p.sku, 'product_status', p.status,
        'unit_cost', CASE WHEN v_can_cost THEN c.unit_cost END,
        'cost_source', CASE WHEN v_can_cost THEN c.source END) ORDER BY oi.created_at, oi.product_name)
      FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id
      LEFT JOIN order_item_costs c ON c.order_item_id = oi.id
      WHERE oi.order_id = p_order_id), '[]'::jsonb),
    'history', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'from_status', h.from_status, 'to_status', h.to_status, 'reason', h.reason,
        'created_at', h.created_at, 'changed_by_email', u.email) ORDER BY h.created_at)
      FROM order_status_history h LEFT JOIN auth.users u ON u.id = h.changed_by
      WHERE h.order_id = p_order_id), '[]'::jsonb),
    'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', pa.id, 'provider', pa.provider, 'amount', pa.amount, 'status', pa.status,
        'transaction_id', pa.provider_transaction_id, 'created_at', pa.created_at,
        'source', pa.provider_response->>'source') ORDER BY pa.created_at)
      FROM payment_attempts pa WHERE pa.order_id = p_order_id), '[]'::jsonb),
    'refunds', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'amount', r.amount, 'status', r.status, 'reason', r.reason, 'method', r.method,
        'reference', r.provider_refund_id, 'created_at', r.created_at, 'verified_at', r.verified_at,
        'verification_note', r.verification_note, 'failure_reason', r.failure_reason,
        'created_by_email', cu.email, 'verified_by_email', vu.email,
        'return_request_id', r.return_request_id) ORDER BY r.created_at)
      FROM refunds r LEFT JOIN auth.users cu ON cu.id = r.created_by
      LEFT JOIN auth.users vu ON vu.id = r.verified_by
      WHERE r.order_id = p_order_id), '[]'::jsonb),
    'returns', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', rr.id, 'type', rr.type, 'reason', rr.reason, 'status', rr.status,
        'requested_at', rr.requested_at, 'resolved_at', rr.resolved_at,
        'resolution_note', rr.resolution_note) ORDER BY rr.requested_at)
      FROM order_return_requests rr WHERE rr.order_id = p_order_id), '[]'::jsonb),
    'notes', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', n.id, 'body', n.body, 'author_email', n.author_email, 'created_at', n.created_at)
        ORDER BY n.created_at DESC)
      FROM admin_notes n WHERE n.entity_type = 'order' AND n.entity_id = p_order_id::text), '[]'::jsonb),
    'customer', (SELECT jsonb_build_object(
        'registered', v_order.customer_id IS NOT NULL,
        'orders_count', count(*),
        'lifetime_value', COALESCE(sum(o.total) FILTER (WHERE o.status NOT IN ('cancelled', 'refunded')), 0),
        'first_order_at', min(o.placed_at))
      FROM orders o WHERE (v_order.customer_id IS NOT NULL AND o.customer_id = v_order.customer_id)
        OR lower(o.email) = lower(v_order.email)),
    'payment_summary', jsonb_build_object('paid', v_paid, 'refunded', v_refunded,
      'refund_pending', v_committed - v_refunded, 'refundable', GREATEST(v_paid - v_committed, 0)),
    'allowed_transitions', to_jsonb(CASE v_order.status
      WHEN 'placed' THEN ARRAY['processing', 'cancelled']
      WHEN 'processing' THEN ARRAY['shipped', 'cancelled']
      WHEN 'shipped' THEN ARRAY['delivered', 'cancelled']
      WHEN 'delivered' THEN CASE WHEN v_paid > 0 AND v_refunded >= v_paid THEN ARRAY['refunded'] ELSE ARRAY[]::text[] END
      ELSE ARRAY[]::text[] END),
    'can_view_costs', v_can_cost
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_order_queue_counts()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (admin_has_permission('orders.view') OR admin_has_permission('dashboard.view')) THEN
    RAISE EXCEPTION 'Permission denied: orders.view required' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT jsonb_build_object(
    'placed', count(*) FILTER (WHERE status = 'placed'),
    'processing', count(*) FILTER (WHERE status = 'processing'),
    'shipped', count(*) FILTER (WHERE status = 'shipped'),
    'delivered', count(*) FILTER (WHERE status = 'delivered'),
    'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
    'refunded', count(*) FILTER (WHERE status = 'refunded'),
    'unpaid_open', count(*) FILTER (WHERE payment_status = 'pending' AND status IN ('placed', 'processing', 'shipped')),
    'stale_placed', count(*) FILTER (WHERE status = 'placed' AND placed_at < now() - interval '24 hours'),
    'stale_shipped', count(*) FILTER (WHERE status = 'shipped' AND shipped_at < now() - interval '7 days'),
    'pending_returns', (SELECT count(*) FROM order_return_requests WHERE status = 'pending'),
    'approved_returns', (SELECT count(*) FROM order_return_requests WHERE status = 'approved'),
    'pending_refunds', (SELECT count(*) FROM refunds WHERE status IN ('pending', 'processing')))
  FROM orders);
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. Function privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.order_amount_paid(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.order_amount_paid(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.validate_discount_code(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_discount_code(text, integer) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.validate_cart_discount(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_cart_discount(text, jsonb) TO anon, authenticated, service_role;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.admin_create_refund(uuid, integer, text, text, uuid)',
    'public.admin_complete_refund(uuid, text, text)', 'public.admin_fail_refund(uuid, text)',
    'public.resolve_return_request(uuid, text, text, text)',
    'public.admin_add_note(text, text, text)', 'public.admin_order_detail(uuid)',
    'public.admin_order_queue_counts()']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;
