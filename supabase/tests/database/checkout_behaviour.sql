-- Checkout behaviour of place_order_with_idempotency (what create-order calls):
-- prices come from products.price, stock is checked and taken, duplicate lines
-- are merged, shipping and discounts match the storefront, COD is the only
-- payment, and a repeated checkout attempt never creates a second order.
-- Everything runs in one transaction and is rolled back.
BEGIN;

DO $$
DECLARE
  v_key text := 'test-key-' || gen_random_uuid();
  r record;
  r2 record;
  v_stock_before int;
  v_stock_after int;
  v_items jsonb := '[
    {"product_id":"heavy-ribbed-cardigan","size":"M","color":"Ivory Cream","quantity":1,"price":1},
    {"product_id":"heavy-ribbed-cardigan","size":"M","color":"Ivory Cream","quantity":1},
    {"product_id":"honey-wide-leg-denim","size":"32","color":"Dark Wash","quantity":1}
  ]';
  v_count int;
  v_failed boolean;
BEGIN
  UPDATE public.products SET price = 1300 WHERE id = 'heavy-ribbed-cardigan';
  UPDATE public.products SET price = 1200 WHERE id = 'honey-wide-leg-denim';
  UPDATE public.product_inventory SET stock_quantity = 5, in_stock = true
    WHERE product_id IN ('heavy-ribbed-cardigan', 'honey-wide-leg-denim');
  SELECT stock_quantity INTO v_stock_before FROM public.product_inventory
    WHERE product_id = 'heavy-ribbed-cardigan' AND size = 'M';

  -- 1. Order: client "price" ignored, duplicate lines merged, free shipping >= 2000
  SELECT * INTO r FROM public.place_order_with_idempotency(
    NULL, 'buyer@example.test', 'Test', 'Buyer', '01012345678', '1 Test St', 'Cairo', 'Cairo',
    NULL, 'standard', 'cod', NULL, v_items, v_key);
  IF r.is_duplicate THEN RAISE EXCEPTION 'FAIL: first attempt reported as duplicate'; END IF;
  IF r.total <> 3800 THEN
    RAISE EXCEPTION 'FAIL: expected total 3800 (2x1300 + 1200, free shipping), got %', r.total;
  END IF;
  SELECT count(*) INTO v_count FROM public.order_items WHERE order_id = r.order_id;
  IF v_count <> 2 THEN RAISE EXCEPTION 'FAIL: duplicate lines not merged (% items)', v_count; END IF;
  PERFORM 1 FROM public.order_items
    WHERE order_id = r.order_id AND product_id = 'heavy-ribbed-cardigan'
      AND quantity = 2 AND price = 1300 AND subtotal = 2600 AND size = 'M' AND color = 'Ivory Cream';
  IF NOT FOUND THEN RAISE EXCEPTION 'FAIL: cardigan line lost size, colour, quantity or price'; END IF;
  PERFORM 1 FROM public.orders
    WHERE id = r.order_id AND payment_provider = 'cod' AND payment_status = 'pending'
      AND status = 'placed' AND shipping_cost = 0 AND subtotal = 3800;
  IF NOT FOUND THEN RAISE EXCEPTION 'FAIL: order is not a pending COD order with free shipping'; END IF;

  -- 2. Stock taken once
  SELECT stock_quantity INTO v_stock_after FROM public.product_inventory
    WHERE product_id = 'heavy-ribbed-cardigan' AND size = 'M';
  IF v_stock_after <> v_stock_before - 2 THEN
    RAISE EXCEPTION 'FAIL: stock % -> %, expected -2', v_stock_before, v_stock_after;
  END IF;

  -- 3. Same attempt again (double click, retry): same order, no new stock taken
  SELECT * INTO r2 FROM public.place_order_with_idempotency(
    NULL, 'buyer@example.test', 'Test', 'Buyer', '01012345678', '1 Test St', 'Cairo', 'Cairo',
    NULL, 'standard', 'cod', NULL, v_items, v_key);
  IF NOT r2.is_duplicate OR r2.order_id <> r.order_id THEN
    RAISE EXCEPTION 'FAIL: repeated attempt created a second order';
  END IF;
  SELECT count(*) INTO v_count FROM public.orders WHERE idempotency_key = v_key;
  IF v_count <> 1 THEN RAISE EXCEPTION 'FAIL: % orders for one attempt', v_count; END IF;
  SELECT stock_quantity INTO v_stock_after FROM public.product_inventory
    WHERE product_id = 'heavy-ribbed-cardigan' AND size = 'M';
  IF v_stock_after <> v_stock_before - 2 THEN RAISE EXCEPTION 'FAIL: retry took stock again'; END IF;

  -- 4. Someone else reusing the attempt key is refused
  v_failed := false;
  BEGIN
    PERFORM * FROM public.place_order_with_idempotency(
      NULL, 'other@example.test', 'O', 'Ther', '01012345678', '1 St', 'Cairo', 'Cairo',
      NULL, 'standard', 'cod', NULL, v_items, v_key);
  EXCEPTION WHEN OTHERS THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: another email reused an attempt key'; END IF;

  -- 5. Standard shipping under 2000 is 100; express is 200
  SELECT * INTO r FROM public.place_order_with_idempotency(
    NULL, 'buyer2@example.test', 'T', 'B', '01012345678', '1 St', 'Cairo', 'Cairo', NULL,
    'standard', 'cod', NULL,
    '[{"product_id":"honey-wide-leg-denim","size":"30","color":"Dark Wash","quantity":1}]',
    'test-key-' || gen_random_uuid());
  IF r.total <> 1300 THEN RAISE EXCEPTION 'FAIL: 1200 + 100 shipping expected, got %', r.total; END IF;
  SELECT * INTO r FROM public.place_order_with_idempotency(
    NULL, 'buyer3@example.test', 'T', 'B', '01012345678', '1 St', 'Cairo', 'Cairo', NULL,
    'express', 'cod', NULL,
    '[{"product_id":"honey-wide-leg-denim","size":"30","color":"Dark Wash","quantity":1}]',
    'test-key-' || gen_random_uuid());
  IF r.total <> 1400 THEN RAISE EXCEPTION 'FAIL: 1200 + 200 express expected, got %', r.total; END IF;

  -- 6. Percentage discount is taken from the database price
  INSERT INTO public.discount_codes (code, discount_type, discount_value)
    VALUES ('TESTTEN', 'percentage', 10);
  SELECT * INTO r FROM public.place_order_with_idempotency(
    NULL, 'buyer4@example.test', 'T', 'B', '01012345678', '1 St', 'Cairo', 'Cairo', NULL,
    'standard', 'cod', 'testten',
    '[{"product_id":"heavy-ribbed-cardigan","size":"L","color":"Ivory Cream","quantity":1}]',
    'test-key-' || gen_random_uuid());
  IF r.total <> 1270 THEN
    RAISE EXCEPTION 'FAIL: 1300 - 130 + 100 shipping expected, got %', r.total;
  END IF;

  -- 7. More than the stock, a sold-out size, an unknown size, a hidden product,
  --    over 10 of one item, a non-COD payment and an invalid code all fail
  UPDATE public.product_inventory SET stock_quantity = 1, in_stock = true
    WHERE product_id = 'honey-wide-leg-denim' AND size = '36';
  UPDATE public.product_inventory SET stock_quantity = 0, in_stock = false
    WHERE product_id = 'honey-wide-leg-denim' AND size = '38';
  UPDATE public.products SET is_active = false WHERE id = 'heavy-ribbed-cardigan';

  FOR r2 IN SELECT * FROM (VALUES
    ('[{"product_id":"honey-wide-leg-denim","size":"36","quantity":2}]'::jsonb, 'standard', 'cod', NULL::text, 'more than stock'),
    ('[{"product_id":"honey-wide-leg-denim","size":"38","quantity":1}]'::jsonb, 'standard', 'cod', NULL, 'sold-out size'),
    ('[{"product_id":"honey-wide-leg-denim","size":"XL","quantity":1}]'::jsonb, 'standard', 'cod', NULL, 'unknown size'),
    ('[{"product_id":"heavy-ribbed-cardigan","size":"S","quantity":1}]'::jsonb, 'standard', 'cod', NULL, 'hidden product'),
    ('[{"product_id":"honey-wide-leg-denim","size":"32","quantity":6},{"product_id":"honey-wide-leg-denim","size":"32","quantity":5}]'::jsonb, 'standard', 'cod', NULL, 'over 10 split across lines'),
    ('[{"product_id":"honey-wide-leg-denim","size":"32","quantity":1}]'::jsonb, 'standard', 'card', NULL, 'non-COD payment'),
    ('[{"product_id":"honey-wide-leg-denim","size":"32","quantity":1}]'::jsonb, 'standard', 'cod', 'NOPE', 'invalid code'),
    ('[]'::jsonb, 'standard', 'cod', NULL, 'empty bag')
  ) AS t(items, delivery, payment, code, label)
  LOOP
    v_failed := false;
    BEGIN
      PERFORM * FROM public.place_order_with_idempotency(
        NULL, 'buyer5@example.test', 'T', 'B', '01012345678', '1 St', 'Cairo', 'Cairo', NULL,
        r2.delivery, r2.payment, r2.code, r2.items, 'test-key-' || gen_random_uuid());
    EXCEPTION WHEN OTHERS THEN v_failed := true;
    END;
    IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: % was accepted', r2.label; END IF;
  END LOOP;

  RAISE NOTICE 'checkout_behaviour: PASS';
END $$;

ROLLBACK;
