-- Migration 072: Index the remaining foreign keys, drop duplicate indexes and
-- keep the chat helpers server-side (forward-only, idempotent)
-- Date: 2026-12-03
--
-- WHY: the production advisors (2026-12-03) and a database built from this
-- repository report the same three things:
--
--   1. Six foreign keys have no index on the referencing column. Deleting or
--      re-keying the referenced customer, admin or wishlist then scans the
--      whole child table, and the admin pages that filter on these columns
--      cannot use an index (advisor unindexed_foreign_keys).
--   2. 055 re-created three indexes that 001 already has under other names,
--      so every write to orders and order_items maintains two identical
--      copies (advisor duplicate_index). 001's names are kept.
--   3. close_conversation and update_conversation_metadata skip their owner
--      check when the conversation is a guest's (user_id IS NULL), so any
--      signed-in user who knew a guest conversation's id could close it or
--      change its topic. Only the chat-ai edge function calls
--      update_conversation_metadata (service role) and nothing calls
--      close_conversation, so signed-in users lose EXECUTE and nothing the
--      storefront or the dashboard does changes. 071 already made
--      create_ticket_from_chat service-role only.
--
-- The tables are small, so plain CREATE INDEX holds its lock for moments.
--
-- Rollback (not recommended):
--   DROP INDEX IF EXISTS <each index created below>;
--   CREATE INDEX idx_orders_customer_id ON orders(customer_id);
--   CREATE INDEX idx_orders_status ON orders(status);
--   CREATE INDEX idx_order_items_product_id ON order_items(product_id);
--   GRANT EXECUTE ON FUNCTION <the two chat functions> TO authenticated;

-- 1. Foreign keys without a covering index.
CREATE INDEX IF NOT EXISTS order_return_requests_customer_id_idx
  ON public.order_return_requests (customer_id);
CREATE INDEX IF NOT EXISTS order_return_requests_resolved_by_idx
  ON public.order_return_requests (resolved_by);
CREATE INDEX IF NOT EXISTS order_status_history_changed_by_idx
  ON public.order_status_history (changed_by);
CREATE INDEX IF NOT EXISTS refunds_created_by_idx
  ON public.refunds (created_by);
CREATE INDEX IF NOT EXISTS wishlist_shares_customer_id_idx
  ON public.wishlist_shares (customer_id);
CREATE INDEX IF NOT EXISTS wishlist_shares_wishlist_id_idx
  ON public.wishlist_shares (wishlist_id);

-- 2. Copies 055 added of indexes 001 already has.
DROP INDEX IF EXISTS public.idx_orders_customer_id;   -- = orders_customer_id_idx
DROP INDEX IF EXISTS public.idx_orders_status;        -- = orders_status_idx
DROP INDEX IF EXISTS public.idx_order_items_product_id; -- = order_items_product_id_idx

-- 3. Chat helpers: edge functions only.
REVOKE EXECUTE ON FUNCTION
  public.close_conversation(uuid),
  public.update_conversation_metadata(uuid, text, text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.close_conversation(uuid),
  public.update_conversation_metadata(uuid, text, text)
TO service_role;
