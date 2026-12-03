-- Migration 071: "talk to a person" in the support chat creates a ticket.
--   * the service role (create-support-ticket edge function) creates a ticket
--     for a guest's conversation, with the email the guest typed, a TK-
--     number and a category, and the conversation waits for a response
--   * it also creates one for a signed-in shopper's conversation (012's owner
--     check refused the service role there)
--   * a second ticket for the same conversation is refused
--   * signed-in users cannot call the conversation helpers (071/072)
\set ON_ERROR_STOP 1
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('c1000000-0000-0000-0000-0000000000c1', 'chat-shopper@example.test'),
  ('c2000000-0000-0000-0000-0000000000c2', 'chat-other@example.test');
INSERT INTO chat_conversations (id, user_id, email, customer_name, topic) VALUES
  ('c0000000-0000-0000-0000-0000000000a1', NULL, 'guest-0f3a@nerveey.shop', 'Customer', NULL),
  ('c0000000-0000-0000-0000-0000000000a2', 'c1000000-0000-0000-0000-0000000000c1',
   'chat-shopper@example.test', 'Nour', 'orders'),
  ('c0000000-0000-0000-0000-0000000000a3', NULL, 'guest-77aa@nerveey.shop', 'Customer', NULL);

CREATE TEMP TABLE chat_result (check_name text, ok boolean, detail text);
GRANT ALL ON chat_result TO authenticated, service_role;

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- Guest conversation, with the email the guest typed.
DO $$
DECLARE v_id uuid; t support_tickets; c chat_conversations;
BEGIN
  v_id := public.create_ticket_from_chat(
    'c0000000-0000-0000-0000-0000000000a1', 'Where is my order',
    'I placed an order last week and it has not arrived yet.', 'normal', ' Guest@Example.test ');
  SELECT * INTO t FROM support_tickets WHERE id = v_id;
  SELECT * INTO c FROM chat_conversations WHERE id = 'c0000000-0000-0000-0000-0000000000a1';
  INSERT INTO chat_result VALUES
    ('guest_ticket_number', t.ticket_number ~ '^TK-[0-9]{6}$', t.ticket_number),
    ('guest_ticket_email', t.email = 'guest@example.test', t.email),
    ('guest_ticket_category', t.category = 'other', t.category),
    ('guest_ticket_open', t.status = 'open' AND t.priority = 'normal', t.status || '/' || t.priority),
    ('guest_conversation_waiting',
      c.status = 'waiting_for_response' AND c.escalated_to_ticket_id = v_id AND c.human_handoff_at IS NOT NULL,
      c.status);
END $$;

-- Signed-in shopper's conversation; no contact email, so the account email.
DO $$
DECLARE v_id uuid; t support_tickets;
BEGIN
  v_id := public.create_ticket_from_chat(
    'c0000000-0000-0000-0000-0000000000a2', 'Wrong size delivered',
    'The shirt I received is a size smaller than the one I ordered.', 'urgent');
  SELECT * INTO t FROM support_tickets WHERE id = v_id;
  INSERT INTO chat_result VALUES
    ('shopper_ticket_owner', t.user_id = 'c1000000-0000-0000-0000-0000000000c1', t.user_id::text),
    ('shopper_ticket_email', t.email = 'chat-shopper@example.test', t.email),
    ('shopper_ticket_topic', t.category = 'orders' AND t.topic = 'orders', t.category),
    ('shopper_ticket_name', t.customer_name = 'Nour', t.customer_name);
END $$;

-- One ticket per conversation.
DO $$
BEGIN
  PERFORM public.create_ticket_from_chat(
    'c0000000-0000-0000-0000-0000000000a1', 'Where is my order',
    'Asking again because nobody answered my first ticket.', 'normal', 'guest@example.test');
  INSERT INTO chat_result VALUES ('one_ticket_per_conversation', false, 'second ticket created');
EXCEPTION WHEN raise_exception THEN
  INSERT INTO chat_result VALUES ('one_ticket_per_conversation',
    SQLERRM = 'A ticket already exists for this conversation', SQLERRM);
END $$;

-- A malformed contact email is refused.
DO $$
BEGIN
  PERFORM public.create_ticket_from_chat(
    'c0000000-0000-0000-0000-0000000000a3', 'Question about sizes',
    'Which size should I order if I am usually between two?', 'low', 'not-an-email');
  INSERT INTO chat_result VALUES ('bad_contact_email', false, 'ticket created');
EXCEPTION WHEN raise_exception THEN
  INSERT INTO chat_result VALUES ('bad_contact_email', SQLERRM = 'Invalid contact email', SQLERRM);
END $$;
RESET ROLE;

-- Signed-in users cannot reach the conversation helpers through the API.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"c2000000-0000-0000-0000-0000000000c2","role":"authenticated"}', true);
DO $$
BEGIN
  PERFORM public.create_ticket_from_chat(
    'c0000000-0000-0000-0000-0000000000a3', 'Question about sizes',
    'Which size should I order if I am usually between two?', 'low', 'x@example.test');
  INSERT INTO chat_result VALUES ('authenticated_create_ticket', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO chat_result VALUES ('authenticated_create_ticket', true, SQLERRM);
END $$;
DO $$
BEGIN
  PERFORM public.close_conversation('c0000000-0000-0000-0000-0000000000a3');
  INSERT INTO chat_result VALUES ('authenticated_close_conversation', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO chat_result VALUES ('authenticated_close_conversation', true, SQLERRM);
END $$;
DO $$
BEGIN
  PERFORM public.update_conversation_metadata('c0000000-0000-0000-0000-0000000000a3', 'billing', NULL);
  INSERT INTO chat_result VALUES ('authenticated_update_metadata', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO chat_result VALUES ('authenticated_update_metadata', true, SQLERRM);
END $$;
RESET ROLE;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM chat_result LOOP
    IF NOT r.ok THEN
      RAISE EXCEPTION 'FAIL: % (%)', r.check_name, r.detail;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM chat_result) <> 14 THEN
    RAISE EXCEPTION 'FAIL: expected 14 chat checks, got %', (SELECT count(*) FROM chat_result);
  END IF;
  IF (SELECT status FROM chat_conversations WHERE id = 'c0000000-0000-0000-0000-0000000000a3')
       IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'FAIL: a signed-in user changed a guest conversation';
  END IF;
END $$;

ROLLBACK;
\echo 'chat_ticket_creation: OK'
