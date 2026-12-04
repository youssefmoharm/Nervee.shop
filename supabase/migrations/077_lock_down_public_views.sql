-- 077: public views are read-only, and stock quantities stay private.
--
-- Found in the security audit (2026-12-04):
-- * review_authors is a SECURITY DEFINER view over customers (so the shop can
--   show reviewers' names). It kept Supabase's default grants, including
--   UPDATE and DELETE for anon. A simple view is auto-updatable and a definer
--   view skips the caller's RLS, so anyone could rename or delete reviewers'
--   customer rows through /rest/v1/review_authors.
-- * product_stock_status (definer view) let anyone read each product's lowest
--   stock count. The store no longer reads it (075): quantities are tracked
--   in Supabase only and the site shows just "Only 1 left".
-- * The other public views also carried write grants they never need.
--
-- Revokes only; no data changes. Reads the storefront uses keep working.

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.review_authors,
     public.product_availability,
     public.product_review_stats,
     public.product_stock_status
  FROM anon, authenticated;

REVOKE SELECT ON public.product_stock_status FROM anon, authenticated;
ALTER VIEW public.product_stock_status SET (security_invoker = true);
