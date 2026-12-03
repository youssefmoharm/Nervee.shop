-- Migration 069: Asking the support chat for a person creates a ticket again
-- (forward-only, idempotent)
-- Date: 2026-12-03
--
-- WHY: create_ticket_from_chat has never been able to insert a ticket.
--   * support_tickets.ticket_number and support_tickets.category are NOT NULL
--     without a default. 010 set the number but not the category; 012's
--     rewrite set neither, so every call failed with a not-null violation.
--   * 012 then moved the conversation to status 'escalated', which the
--     chat_conversations valid_status check does not allow.
--   * For a signed-in shopper's conversation the owner check refused the
--     service role too (auth.uid() is NULL for it), and the service role is
--     the only caller (the create-support-ticket edge function).
-- Production on 2026-12-03: 0 support tickets and 0 escalated conversations
-- out of 236; every escalation ended in "Failed to create ticket".
--
-- This version:
--   * sets ticket_number from generate_ticket_number(), trying again if the
--     random number is already taken, and category from the conversation's
--     topic ('other' when it has none);
--   * copies the shopper's name and the conversation topic;
--   * takes the email a guest typed in the chat (p_contact_email), because a
--     guest's conversation only holds a placeholder address. NULL keeps the
--     conversation's email (signed-in shoppers, and the edge function before
--     this change);
--   * marks the conversation waiting_for_response with human_handoff_at, as
--     010 did;
--   * lets the service role and admins act on any conversation and a
--     signed-in shopper only on their own.
-- The input checks are unchanged. The signature gains a parameter, so the old
-- function is dropped and the grants are set again: service role only, as
-- no browser code calls it.
--
-- Rollback: DROP FUNCTION public.create_ticket_from_chat(uuid, text, text, text, text);
--   then re-create 012's version (which cannot create a ticket, see above).

DROP FUNCTION IF EXISTS public.create_ticket_from_chat(uuid, text, text, text);

CREATE OR REPLACE FUNCTION public.create_ticket_from_chat(
  p_conversation_id UUID,
  p_subject TEXT,
  p_description TEXT,
  p_priority TEXT DEFAULT 'normal',
  p_contact_email TEXT DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conversation chat_conversations%ROWTYPE;
  v_ticket_id UUID;
  v_caller_uid UUID := auth.uid();
  v_is_service BOOLEAN := auth.role() IS NOT DISTINCT FROM 'service_role';
  v_is_admin BOOLEAN := false;
  v_email TEXT := lower(trim(p_contact_email));
  v_attempt INTEGER := 0;
  v_constraint TEXT;
BEGIN
  IF p_priority IS NULL OR p_priority NOT IN ('urgent', 'normal', 'low') THEN
    RAISE EXCEPTION 'Invalid priority' USING ERRCODE = 'P0001';
  END IF;
  IF length(trim(p_subject)) < 5 OR length(trim(p_subject)) > 200 THEN
    RAISE EXCEPTION 'Subject must be 5-200 characters' USING ERRCODE = 'P0001';
  END IF;
  IF length(trim(p_description)) < 20 OR length(trim(p_description)) > 5000 THEN
    RAISE EXCEPTION 'Description must be 20-5000 characters' USING ERRCODE = 'P0001';
  END IF;
  IF v_email = '' THEN
    v_email := NULL;
  END IF;
  IF v_email IS NOT NULL
     AND (length(v_email) > 254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$') THEN
    RAISE EXCEPTION 'Invalid contact email' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_conversation FROM chat_conversations WHERE id = p_conversation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found' USING ERRCODE = 'P0001';
  END IF;

  IF v_caller_uid IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM admin_users WHERE user_id = v_caller_uid) INTO v_is_admin;
  END IF;

  IF NOT v_is_service AND NOT v_is_admin
     AND (v_conversation.user_id IS NULL OR v_caller_uid IS DISTINCT FROM v_conversation.user_id) THEN
    RAISE EXCEPTION 'Forbidden: conversation belongs to another user' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM support_tickets WHERE conversation_id = p_conversation_id) THEN
    RAISE EXCEPTION 'A ticket already exists for this conversation' USING ERRCODE = 'P0001';
  END IF;

  LOOP
    BEGIN
      INSERT INTO support_tickets (
        ticket_number, conversation_id, user_id, email, customer_name,
        subject, description, category, topic, priority, status
      ) VALUES (
        generate_ticket_number(),
        p_conversation_id,
        v_conversation.user_id,
        COALESCE(v_email, lower(v_conversation.email)),
        v_conversation.customer_name,
        trim(p_subject),
        trim(p_description),
        COALESCE(v_conversation.topic, 'other'),
        v_conversation.topic,
        p_priority,
        'open'
      )
      RETURNING id INTO v_ticket_id;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      v_attempt := v_attempt + 1;
      IF v_constraint IS DISTINCT FROM 'support_tickets_ticket_number_key' OR v_attempt >= 5 THEN
        RAISE;
      END IF;
    END;
  END LOOP;

  UPDATE chat_conversations
  SET escalated_to_ticket_id = v_ticket_id,
      status = 'waiting_for_response',
      human_handoff_at = NOW()
  WHERE id = p_conversation_id;

  RETURN v_ticket_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION
  public.create_ticket_from_chat(uuid, text, text, text, text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.create_ticket_from_chat(uuid, text, text, text, text)
TO service_role;
