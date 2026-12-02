-- Migration 060: Admin analytics views run with the caller's permissions
-- Date: 2026-11-29 (rewritten 2026-12-02, security audit)
--
-- The original version of this file dropped the four admin analytics views
-- with CASCADE and recreated them against columns/tables that do not exist
-- in this schema (orders.total_amount, products.sku, categories,
-- customers.country/state), then GRANTed them to anon. It could never apply
-- (it fails on the first CREATE VIEW), and had it applied it would have
-- deleted the real views from migration 046 and exposed revenue to
-- anonymous visitors.
--
-- Intended effect, done safely and idempotently: keep the 046 definitions,
-- switch them to security_invoker so the underlying RLS (admin-only reads on
-- orders/customers) applies, and make sure anon cannot read them.

ALTER VIEW IF EXISTS admin_dashboard_overview SET (security_invoker = true);
ALTER VIEW IF EXISTS product_performance SET (security_invoker = true);
ALTER VIEW IF EXISTS sales_by_category SET (security_invoker = true);
ALTER VIEW IF EXISTS sales_by_location SET (security_invoker = true);

DO $$
DECLARE v TEXT;
BEGIN
  FOREACH v IN ARRAY ARRAY['admin_dashboard_overview','product_performance','sales_by_category','sales_by_location'] LOOP
    IF to_regclass('public.' || v) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon', v);
    END IF;
  END LOOP;
END $$;
