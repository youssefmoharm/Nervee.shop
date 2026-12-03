-- Migration 066: Repair production schema drift (forward-only, idempotent)
-- Date: 2026-12-02
--
-- WHY: a catalog diff of production (2026-12-02) against a database built
-- from this repository found three differences that break or weaken the live
-- store. Each comes from a change that never reached production:
--
--   1. admin_users SELECT for authenticated. Production ran the first text of
--      054, which revoked it; the line `GRANT SELECT ON admin_users TO
--      authenticated` was added to 054 after it had been applied. Every RLS
--      policy shaped `auth.uid() IN (SELECT user_id FROM admin_users)` is
--      evaluated with the caller's rights, so for signed-in users it raises
--      "permission denied for table admin_users": customers cannot load
--      their orders or profile, and the admin check in AuthContext always
--      returns false. RLS stays on; the policy "Users can check own admin
--      status" (user_id = auth.uid()) limits each user to their own row.
--   2. product_inventory.valid_stock. 041_prevent_negative_stock never ran in
--      production because production had already recorded version 041 for a
--      different file. Production has no negative rows (checked 2026-12-02).
--   3. product_availability / product_review_stats were recreated in
--      production without security_invoker after 026 set it (outside the
--      migration history), so they bypass RLS (Supabase advisor
--      security_definer_view). Verified on production in a rolled-back
--      transaction: anon sees the same rows either way.
--
-- On a database built from this repository every statement is a no-op.
-- Rollback (not recommended): REVOKE SELECT ON admin_users FROM authenticated;
--   ALTER TABLE product_inventory DROP CONSTRAINT valid_stock;
--   ALTER VIEW product_availability RESET (security_invoker); same for
--   product_review_stats.

-- 1. Signed-in users may read (only) their own admin_users row.
GRANT SELECT ON public.admin_users TO authenticated;

-- 2. Stock can never go negative.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.product_inventory'::regclass AND conname = 'valid_stock'
  ) THEN
    ALTER TABLE public.product_inventory
      ADD CONSTRAINT valid_stock CHECK (stock_quantity >= 0);
  END IF;
END $$;

-- 3. Public catalog views run with the caller's rights.
ALTER VIEW IF EXISTS public.product_availability SET (security_invoker = true);
ALTER VIEW IF EXISTS public.product_review_stats SET (security_invoker = true);
