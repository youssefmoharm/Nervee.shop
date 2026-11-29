-- Migration 061: Remove duplicate admin activity triggers
-- Date: 2026-11-29
--
-- This migration removes duplicate triggers created by migrations 044 and 057.
-- Both migrations created identical log_admin_activity() functions and triggers
-- on orders, admin_users, and product_inventory tables, causing:
-- - Duplicate audit log entries
-- - Race conditions on concurrent operations
-- - Performance degradation
--
-- We keep only the RPC-based auditing from migration 050.

-- Drop duplicate triggers if they exist
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON orders;
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON admin_users;
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON product_inventory;

-- Drop duplicate function if it exists
DROP FUNCTION IF EXISTS log_admin_activity();

-- Note: RPC-based auditing from migration 050 remains functional
-- Use admin_log_activity() RPC for new audit entries
