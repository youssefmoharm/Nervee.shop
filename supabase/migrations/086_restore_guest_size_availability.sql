-- 086: guests can see sizes again (launch blocker).
--
-- Found in the production readiness audit (2026-12-04), on the live site:
-- every product page showed no sizes to signed-out visitors, so "Add to bag"
-- could never succeed and guests could not order at all.
--
-- Cause: 075 redefined product_availability (a security_invoker view) as
--   SELECT product_id, size, in_stock, (stock_quantity = 1) AS last_one
--   FROM product_inventory
-- but anon has column-level SELECT only on product_id, size and in_stock
-- (stock counts are private, 021/066). A security_invoker view runs with the
-- caller's privileges, so for anon the whole query fails with "permission
-- denied for table product_inventory" (PostgREST 401). The storefront then
-- treats every product as having no sizes (productService.attachAvailability).
-- Signed-in shoppers were unaffected because authenticated can read
-- stock_quantity.
--
-- Fix: store the "exactly one left" flag as a generated column, grant anon
-- read on that boolean only, and point the view at it. Guests still cannot
-- read stock quantities. The view keeps the same columns, so the storefront
-- code does not change.
--
-- Rollback: DROP VIEW public.product_availability; recreate it as in 075;
--           ALTER TABLE public.product_inventory DROP COLUMN last_one;

ALTER TABLE public.product_inventory
  ADD COLUMN IF NOT EXISTS last_one boolean GENERATED ALWAYS AS (stock_quantity = 1) STORED;

GRANT SELECT (last_one) ON public.product_inventory TO anon, authenticated;

CREATE OR REPLACE VIEW public.product_availability WITH (security_invoker = true) AS
  SELECT product_id, size, in_stock, last_one
  FROM public.product_inventory;

GRANT SELECT ON public.product_availability TO anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.product_availability FROM anon, authenticated;
