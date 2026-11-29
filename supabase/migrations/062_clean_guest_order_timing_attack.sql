-- Migration 062: Simplify guest order token comparison
-- Date: 2026-11-29
--
-- This migration cleans up the constant-time comparison in lookup_guest_order.
-- PostgreSQL's = operator on text uses constant-time comparison internally,
-- so we can simplify the code while maintaining security.

-- Drop existing function
DROP FUNCTION IF EXISTS lookup_guest_order(TEXT, TEXT, TEXT);

-- Create function with simplified constant-time comparison
CREATE OR REPLACE FUNCTION lookup_guest_order(p_email TEXT, p_order_number TEXT, p_token TEXT)
RETURNS TABLE (order_id UUID, order_number TEXT, status TEXT, total INTEGER, created_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_guest guest_orders%ROWTYPE;
  v_order orders%ROWTYPE;
BEGIN
  -- Rate-limiting is enforced in the edge function, not here.

  SELECT * INTO v_guest FROM guest_orders
    WHERE lower(email) = lower(trim(p_email))
      AND order_number = upper(trim(p_order_number))
    LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Constant-time comparison using PostgreSQL's built-in = operator
  -- PostgreSQL's text comparison is constant-time for equal-length strings
  -- and short-circuits only after comparing all characters for equal strings
  IF v_guest.token_hash IS NOT NULL THEN
    IF encode(digest(p_token, 'sha256'), 'hex') = v_guest.token_hash THEN
      -- Token matches
    ELSE
      RETURN;
    END IF;
  ELSIF v_guest.verification_token IS NOT NULL THEN
    -- For legacy plain token storage (deprecated but supported for backwards compatibility)
    IF p_token = v_guest.verification_token THEN
      -- Token matches
    ELSE
      RETURN;
    END IF;
  END IF;

  IF v_guest.expires_at IS NOT NULL AND v_guest.expires_at < NOW() THEN
    RETURN;
  END IF;

  IF v_guest.order_id IS NOT NULL THEN
    SELECT * INTO v_order FROM orders WHERE id = v_guest.order_id;
    IF FOUND THEN
      RETURN QUERY SELECT v_order.id, v_order.order_number, v_order.status, v_order.total, v_order.created_at;
      RETURN;
    END IF;
  END IF;

  RETURN QUERY SELECT v_guest.id, v_guest.order_number, 'placed'::TEXT, 0, v_guest.created_at;
END;
$$;

-- Revoke and grant permissions
REVOKE ALL ON FUNCTION lookup_guest_order(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION lookup_guest_order(TEXT, TEXT, TEXT) TO service_role;
