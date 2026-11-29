-- Migration 060: Fix admin analytics views security
-- Date: 2026-11-29
--
-- This migration fixes RLS bypass in admin analytics views by adding
-- security_invoker=true to ensure views run with caller's permissions.

-- Drop existing views (if they exist) to recreate with security fix
DROP VIEW IF EXISTS admin_dashboard_overview CASCADE;
DROP VIEW IF EXISTS product_performance CASCADE;
DROP VIEW IF EXISTS sales_by_category CASCADE;
DROP VIEW IF EXISTS sales_by_location CASCADE;

-- Recreate views with security_invoker = true
CREATE VIEW admin_dashboard_overview WITH (security_invoker = true) AS
SELECT
  (SELECT COUNT(*) FROM orders WHERE status = 'completed') AS total_orders,
  (SELECT SUM(total_amount) FROM orders WHERE status = 'completed') AS total_revenue,
  (SELECT COUNT(*) FROM customers) AS total_customers,
  (SELECT COUNT(*) FROM products) AS total_products;

CREATE VIEW product_performance WITH (security_invoker = true) AS
SELECT
  p.id AS product_id,
  p.name,
  p.sku,
  COALESCE(SUM(oi.quantity), 0) AS total_sold,
  COALESCE(SUM(oi.quantity * oi.price), 0) AS total_revenue
FROM products p
LEFT JOIN order_items oi ON p.id = oi.product_id
LEFT JOIN orders o ON oi.order_id = o.id AND o.status = 'completed'
GROUP BY p.id, p.name, p.sku;

CREATE VIEW sales_by_category WITH (security_invoker = true) AS
SELECT
  c.name AS category_name,
  COUNT(DISTINCT o.id) AS order_count,
  SUM(oi.quantity) AS units_sold,
  SUM(oi.quantity * oi.price) AS total_revenue
FROM categories c
JOIN products p ON c.id = p.category_id
JOIN order_items oi ON p.id = oi.product_id
JOIN orders o ON oi.order_id = o.id AND o.status = 'completed'
GROUP BY c.name;

CREATE VIEW sales_by_location WITH (security_invoker = true) AS
SELECT
  c.country,
  c.state,
  COUNT(DISTINCT o.id) AS order_count,
  SUM(oi.quantity) AS units_sold,
  SUM(oi.quantity * oi.price) AS total_revenue
FROM customers c
JOIN orders o ON c.id = o.customer_id
JOIN order_items oi ON o.id = oi.order_id
WHERE o.status = 'completed'
GROUP BY c.country, c.state;

-- Re-grant permissions (if they were previously granted)
GRANT SELECT ON admin_dashboard_overview TO anon;
GRANT SELECT ON admin_dashboard_overview TO authenticated;
GRANT SELECT ON product_performance TO anon;
GRANT SELECT ON product_performance TO authenticated;
GRANT SELECT ON sales_by_category TO anon;
GRANT SELECT ON sales_by_category TO authenticated;
GRANT SELECT ON sales_by_location TO anon;
GRANT SELECT ON sales_by_location TO authenticated;
