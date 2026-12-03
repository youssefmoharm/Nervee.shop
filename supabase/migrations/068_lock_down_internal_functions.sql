-- Migration 068: Stop the public API from calling internal functions (idempotent)
-- Date: 2026-12-03
--
-- WHY: on Supabase every function created in the public schema is granted
-- EXECUTE directly to anon and authenticated (default privileges), and
-- PostgREST serves it at /rest/v1/rpc/<name>. REVOKE ... FROM PUBLIC (as in
-- 063) does not remove those direct grants. The production security advisor
-- (2026-12-02) showed anyone holding the public anon key could call:
--   * place_order_with_idempotency: places an order for any p_customer_id and
--     any email while skipping the create-order edge function (rate limit,
--     input validation, confirmation email). Fake orders reserve real stock.
--   * find_abandoned_carts_for_email, find_back_in_stock_notifications:
--     return customer emails and cart contents.
--   * create_unsubscribe_token, should_send_email, log_email_send, mark_*:
--     mint unsubscribe links for any address, reveal who unsubscribed, forge
--     email log rows and suppress pending emails.
--   * cleanup_expired_idempotency, generate_order_number,
--     generate_ticket_number: internal helpers.
--   * trigger functions: PostgreSQL does not check EXECUTE when a trigger
--     fires, so no API role needs it.
-- Only the edge functions (service_role) and pg_cron (postgres) call the
-- helpers above; no browser code does. The admin chat functions and
-- verify_review_purchase already reject callers without a session, so anon
-- loses them too; signed-in users keep them.
--
-- Also pins update_conversation_on_message's search_path (advisor
-- function_search_path_mutable).
--
-- A function that is dropped and re-created later gets the default grants
-- back; supabase/tests/database/function_privileges.sql fails in CI when a
-- SECURITY DEFINER function is callable by anon or authenticated without
-- being on its allowlist.
--
-- Rollback: GRANT EXECUTE ON FUNCTION <signature> TO anon, authenticated;
--   ALTER FUNCTION public.update_conversation_on_message() RESET search_path;

REVOKE EXECUTE ON FUNCTION
  public.place_order_with_idempotency(uuid, text, text, text, text, text, text, text, text, text, text, text, jsonb, text),
  public.cleanup_expired_idempotency(),
  public.create_unsubscribe_token(text, text),
  public.find_abandoned_carts_for_email(),
  public.find_back_in_stock_notifications(),
  public.generate_order_number(),
  public.generate_ticket_number(),
  public.log_email_send(text, text, text, jsonb, text, text),
  public.mark_back_in_stock_notified(uuid),
  public.mark_cart_abandonment_email_sent(text),
  public.mark_cart_abandonment_recovered(text),
  public.should_send_email(text, text),
  public.handle_new_user(),
  public.log_admin_activity(),
  public.update_updated_at_column(),
  public.update_conversation_on_message()
FROM PUBLIC, anon, authenticated;

-- The edge functions call these with the service role key.
GRANT EXECUTE ON FUNCTION
  public.place_order_with_idempotency(uuid, text, text, text, text, text, text, text, text, text, text, text, jsonb, text),
  public.cleanup_expired_idempotency(),
  public.create_unsubscribe_token(text, text),
  public.find_abandoned_carts_for_email(),
  public.find_back_in_stock_notifications(),
  public.log_email_send(text, text, text, jsonb, text, text),
  public.mark_back_in_stock_notified(uuid),
  public.mark_cart_abandonment_email_sent(text),
  public.mark_cart_abandonment_recovered(text),
  public.should_send_email(text, text)
TO service_role;

-- Need a signed-in caller (they raise for anon); keep them for authenticated.
REVOKE EXECUTE ON FUNCTION
  public.active_conversations_for_admin(),
  public.tickets_needing_attention_for_admin(),
  public.verify_review_purchase(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.active_conversations_for_admin(),
  public.tickets_needing_attention_for_admin(),
  public.verify_review_purchase(uuid)
TO authenticated, service_role;

ALTER FUNCTION public.update_conversation_on_message() SET search_path = public;
