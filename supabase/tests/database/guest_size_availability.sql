-- Checks for 086: a signed-out visitor can read size availability and the
-- "only one left" flag, but still not stock quantities. Rolled back.
\set ON_ERROR_STOP 1
BEGIN;

INSERT INTO products (id, slug, name, category, price, description, material, care)
  VALUES ('avail-p1', 'avail-p1', 'Avail Tee', 'T-Shirts', 500, 'd', 'm', '[]');
INSERT INTO product_inventory (product_id, size, stock_quantity, in_stock) VALUES
  ('avail-p1', 'S', 1, true), ('avail-p1', 'M', 5, true), ('avail-p1', 'L', 0, false);

DO $$
DECLARE n int; n_last int; n_in int;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  SELECT count(*), count(*) FILTER (WHERE last_one), count(*) FILTER (WHERE in_stock)
    INTO n, n_last, n_in
    FROM product_availability WHERE product_id = 'avail-p1';
  IF n <> 3 OR n_last <> 1 OR n_in <> 2 THEN
    RAISE EXCEPTION 'FAIL: anon availability rows=% last_one=% in_stock=%', n, n_last, n_in;
  END IF;
  BEGIN
    PERFORM stock_quantity FROM product_inventory LIMIT 1;
    RAISE EXCEPTION 'FAIL: anon can read stock_quantity';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
END $$;

ROLLBACK;
