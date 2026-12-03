-- Migration 065 (was 057_verify_returns_table_match on main). Renumbered on
-- 2026-12-02 because production recorded version 057 for admin_audit_trigger.
-- Migration 057: Verify the dashboard RPC exists and exposes the expected result.
-- Do not execute the SECURITY DEFINER RPC here: migrations run without an end-user
-- JWT, so auth.uid() is NULL and the intentional admin authorization rejects it.
-- Runtime behavior must be tested later with a real admin session.

DO $$
DECLARE
  v_result text;
BEGIN
  IF to_regprocedure('public.get_dashboard_overview(timestamptz,timestamptz,timestamptz,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'get_dashboard_overview RPC is missing';
  END IF;

  SELECT pg_get_function_result(
    'public.get_dashboard_overview(timestamptz,timestamptz,timestamptz,timestamptz)'::regprocedure
  ) INTO v_result;

  IF v_result NOT LIKE '%current_revenue%' OR v_result NOT LIKE '%products_sold%' THEN
    RAISE EXCEPTION 'get_dashboard_overview result signature is incomplete: %', v_result;
  END IF;

  RAISE NOTICE 'Dashboard RPC signature verified. Runtime authorization requires an authenticated admin test.';
END;
$$;
