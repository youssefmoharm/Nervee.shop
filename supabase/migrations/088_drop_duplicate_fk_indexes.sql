-- 088: drop the six foreign-key indexes that 087 added by mistake.
-- Migration 072 already indexes these columns (order_return_requests_customer_id_idx,
-- order_return_requests_resolved_by_idx, order_status_history_changed_by_idx,
-- refunds_created_by_idx, wishlist_shares_customer_id_idx, wishlist_shares_wishlist_id_idx),
-- so the idx_* copies only add write cost. The 072 indexes stay; FK coverage is unchanged.
-- No data is touched.

DROP INDEX IF EXISTS public.idx_order_return_requests_customer_id;
DROP INDEX IF EXISTS public.idx_order_return_requests_resolved_by;
DROP INDEX IF EXISTS public.idx_order_status_history_changed_by;
DROP INDEX IF EXISTS public.idx_refunds_created_by;
DROP INDEX IF EXISTS public.idx_wishlist_shares_customer_id;
DROP INDEX IF EXISTS public.idx_wishlist_shares_wishlist_id;
