-- Migration 076: support ticket workflow for the admin dashboard.
--
-- support_tickets / ticket_responses are read-only to admins through RLS
-- (migration 069). Status, priority, assignment and staff replies go through
-- these RPCs so every change is permission-checked (support.write), keeps
-- the resolution timestamps consistent and lands in the audit log.
-- Internal notes use admin_notes (entity_type 'support_ticket').

CREATE OR REPLACE FUNCTION public.admin_update_support_ticket(
  p_id uuid, p_status text, p_priority text DEFAULT NULL, p_assigned_to text DEFAULT NULL)
RETURNS support_tickets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old support_tickets;
  v_row support_tickets;
BEGIN
  PERFORM admin_require('support.write');
  IF p_status NOT IN ('open', 'in_progress', 'waiting_customer', 'resolved', 'closed') THEN
    RAISE EXCEPTION 'Invalid ticket status %', p_status USING ERRCODE = 'P0001';
  END IF;
  IF p_priority IS NOT NULL AND p_priority NOT IN ('urgent', 'normal', 'low') THEN
    RAISE EXCEPTION 'Invalid priority %', p_priority USING ERRCODE = 'P0001';
  END IF;
  IF p_assigned_to IS NOT NULL AND char_length(p_assigned_to) > 120 THEN
    RAISE EXCEPTION 'Assignee must be 120 characters or fewer' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO v_old FROM support_tickets WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ticket not found' USING ERRCODE = 'P0001';
  END IF;
  UPDATE support_tickets SET
    status = p_status,
    priority = COALESCE(p_priority, priority),
    assigned_to = CASE WHEN p_assigned_to IS NULL THEN assigned_to ELSE NULLIF(trim(p_assigned_to), '') END,
    resolved_at = CASE WHEN p_status IN ('resolved', 'closed') THEN COALESCE(resolved_at, now()) ELSE NULL END,
    updated_at = now()
  WHERE id = p_id RETURNING * INTO v_row;
  PERFORM admin_audit('support.ticket_updated', 'support_tickets', p_id::text,
    jsonb_build_object('status', v_old.status, 'priority', v_old.priority, 'assigned_to', v_old.assigned_to),
    jsonb_build_object('status', v_row.status, 'priority', v_row.priority, 'assigned_to', v_row.assigned_to),
    jsonb_build_object('ticket_number', v_row.ticket_number));
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reply_support_ticket(p_id uuid, p_message text)
RETURNS ticket_responses
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ticket support_tickets;
  v_row ticket_responses;
  v_email text := (SELECT email FROM auth.users WHERE id = auth.uid());
BEGIN
  PERFORM admin_require('support.write');
  IF p_message IS NULL OR char_length(trim(p_message)) NOT BETWEEN 2 AND 5000 THEN
    RAISE EXCEPTION 'Replies must be 2-5000 characters' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO v_ticket FROM support_tickets WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ticket not found' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO ticket_responses (ticket_id, sender_type, sender_email, sender_name, message)
  VALUES (p_id, 'admin', COALESCE(v_email, 'support'), 'NERVE Support', trim(p_message))
  RETURNING * INTO v_row;
  UPDATE support_tickets SET
    first_response_at = COALESCE(first_response_at, now()),
    status = CASE WHEN status IN ('open', 'in_progress') THEN 'waiting_customer' ELSE status END,
    updated_at = now()
  WHERE id = p_id;
  PERFORM admin_audit('support.ticket_replied', 'support_tickets', p_id::text, NULL,
    jsonb_build_object('response_id', v_row.id), jsonb_build_object('ticket_number', v_ticket.ticket_number));
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_support_ticket(uuid, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_reply_support_ticket(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_support_ticket(uuid, text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_reply_support_ticket(uuid, text) TO authenticated, service_role;
