-- 075: "Only 1 left" on the storefront, without showing stock numbers.
--
-- The owner tracks quantities in Supabase only. The store shows no counts and
-- no "Low stock" badge; the one message shoppers see is "Only 1 left" when a
-- size has exactly one piece. product_availability therefore gains a boolean
-- `last_one` (stock_quantity = 1) next to `in_stock`. It stays
-- security_invoker and adds no quantity column.
--
-- Rollback: CREATE OR REPLACE cannot drop a column; recreate the view as in
-- 026 (DROP VIEW product_availability; CREATE VIEW ... SELECT product_id,
-- size, in_stock FROM product_inventory; GRANT SELECT TO anon, authenticated).

CREATE OR REPLACE VIEW public.product_availability
WITH (security_invoker = true) AS
SELECT product_id, size, in_stock, (stock_quantity = 1) AS last_one
FROM public.product_inventory;

GRANT SELECT ON public.product_availability TO anon, authenticated;
