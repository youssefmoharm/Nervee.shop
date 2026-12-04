-- 087: review integrity, avatar upload limits, pinned search_path,
--      confirmed-email check for chat context, missing foreign-key indexes.
--
-- Found in the production readiness audit (2026-12-04):
--
-- * product_reviews kept Supabase's default table-wide INSERT/UPDATE grants.
--   The only RLS rule is "own reviews" (customer_id = auth.uid()), so any
--   signed-in shopper could insert or edit their own review with
--   verified = true ("Verified purchase" badge without buying) and any
--   helpful_count. verified is meant to be set only by verify_review_purchase
--   and helpful_count only by vote_review_helpful (both SECURITY DEFINER, so
--   they are unaffected by these column grants).
--   Fix: column-level grants. The storefront (src/services/reviewService.ts)
--   only inserts product_id, customer_id, rating, title, comment, photos and
--   only updates rating, title, comment, so nothing it does changes.
--
-- * The public "avatars" bucket had no size or type limit. A signed-in user
--   could upload any file type (HTML, SVG, executables) of any size into
--   their own folder and get a public URL on the project's storage domain.
--   Fix: 2 MB limit, JPEG/PNG/WebP only (same family as review-photos).
--   No avatar files exist today (0 objects), so nothing is invalidated.
--
-- * Six helper functions had a mutable search_path (Supabase linter 0011).
--
-- * get_ai_context trusted auth.users.email without checking it was
--   confirmed. Email confirmation is on today, but if it is ever turned off a
--   new account registered with a guest's email address would see that
--   guest's recent orders through the chat assistant. Now it requires
--   email_confirmed_at.
--
-- * Six foreign keys had no covering index (performance advisor).
--
-- Grants, a bucket setting, function settings and indexes only. No rows are
-- changed or deleted. Rollback statements are at the end of this file.

-- ── Reviews: customers may write content, never the trust fields ──────────
REVOKE INSERT, UPDATE ON public.product_reviews FROM anon, authenticated;
GRANT INSERT (product_id, customer_id, rating, title, comment, photos)
  ON public.product_reviews TO authenticated;
GRANT UPDATE (rating, title, comment, photos)
  ON public.product_reviews TO authenticated;

-- ── Avatars: images only, 2 MB ─────────────────────────────────────────────
UPDATE storage.buckets
SET file_size_limit = 2097152,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'avatars';

-- ── Pin search_path on helper functions ────────────────────────────────────
ALTER FUNCTION public.admin_check_range(timestamp with time zone, timestamp with time zone)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.admin_safe_tz(text) SET search_path = public, pg_temp;
ALTER FUNCTION public.compute_discount_amount(text, integer, integer)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.customer_matches_rules(jsonb, integer, bigint, timestamp with time zone,
  timestamp with time zone, integer, boolean, text) SET search_path = public, pg_temp;
ALTER FUNCTION public.discount_line_eligible(public.discount_codes, text, text)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.fmt_egp(bigint) SET search_path = public, pg_temp;

-- ── Chat context: only for a confirmed email ───────────────────────────────
CREATE OR REPLACE FUNCTION public.get_ai_context(p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_customer_id UUID;
  v_result JSONB;
  v_caller_uid UUID;
  v_caller_email TEXT;
  v_confirmed BOOLEAN;
BEGIN
  v_caller_uid := auth.uid();
  IF v_caller_uid IS NOT NULL THEN
    SELECT email, email_confirmed_at IS NOT NULL INTO v_caller_email, v_confirmed
      FROM auth.users WHERE id = v_caller_uid;
    IF NOT EXISTS (SELECT 1 FROM admin_users WHERE user_id = v_caller_uid) THEN
      -- A customer may only read their own, confirmed, email's context.
      IF lower(trim(p_email)) IS DISTINCT FROM lower(trim(v_caller_email)) OR NOT COALESCE(v_confirmed, false) THEN
        RAISE EXCEPTION 'Forbidden: can only query own context' USING ERRCODE = '42501';
      END IF;
    END IF;
  ELSE
    -- No user: only the service role (edge functions) gets real context.
    IF auth.jwt() IS NULL OR (auth.jwt()->>'role') IS DISTINCT FROM 'service_role' THEN
      RETURN jsonb_build_object('recent_orders', '[]'::jsonb, 'open_tickets', '[]'::jsonb);
    END IF;
  END IF;

  SELECT id INTO v_customer_id FROM customers WHERE lower(email) = lower(trim(p_email)) LIMIT 1;

  SELECT jsonb_build_object(
    'recent_orders', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'order_number', o.order_number, 'status', o.status, 'total', o.total, 'placed_at', o.placed_at
      ))
      FROM (SELECT * FROM orders WHERE lower(email) = lower(trim(p_email)) OR customer_id = v_customer_id
            ORDER BY placed_at DESC LIMIT 5) o
    ), '[]'::jsonb),
    'open_tickets', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('ticket_number', t.ticket_number, 'status', t.status))
      FROM (SELECT * FROM support_tickets
            WHERE (lower(email) = lower(trim(p_email)) OR user_id = v_customer_id)
              AND status <> 'closed'
            LIMIT 5) t
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$function$;

-- ── Missing foreign-key indexes ────────────────────────────────────────────
-- NOTE: these duplicate indexes from 072 and are dropped again in 088.
CREATE INDEX IF NOT EXISTS idx_order_return_requests_customer_id ON public.order_return_requests (customer_id);
CREATE INDEX IF NOT EXISTS idx_order_return_requests_resolved_by ON public.order_return_requests (resolved_by);
CREATE INDEX IF NOT EXISTS idx_order_status_history_changed_by ON public.order_status_history (changed_by);
CREATE INDEX IF NOT EXISTS idx_refunds_created_by ON public.refunds (created_by);
CREATE INDEX IF NOT EXISTS idx_wishlist_shares_customer_id ON public.wishlist_shares (customer_id);
CREATE INDEX IF NOT EXISTS idx_wishlist_shares_wishlist_id ON public.wishlist_shares (wishlist_id);

-- ── Rollback (run by hand only if needed) ──────────────────────────────────
-- GRANT INSERT, UPDATE ON public.product_reviews TO anon, authenticated;
-- UPDATE storage.buckets SET file_size_limit = NULL, allowed_mime_types = NULL WHERE id = 'avatars';
-- ALTER FUNCTION ... RESET search_path;  (for each of the six above)
-- get_ai_context: re-run its definition from 071_fix_chat_ticket_creation.sql or earlier.
-- DROP INDEX IF EXISTS idx_order_return_requests_customer_id, idx_order_return_requests_resolved_by,
--   idx_order_status_history_changed_by, idx_refunds_created_by,
--   idx_wishlist_shares_customer_id, idx_wishlist_shares_wishlist_id;
