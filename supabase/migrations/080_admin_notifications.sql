-- Migration 078: admin notification center.
--
-- Notifications are generated in the database, next to the events they
-- describe, so nothing depends on a browser being open:
--   * triggers: new order, payment captured / failed, return or cancellation
--     requested, refund awaiting verification, contact message, support
--     ticket, low / out of stock, unusually large manual stock change,
--     failed email delivery
--   * admin_run_alert_checks() (pg_cron, hourly): demand spikes per product,
--     order volume spikes and droughts, orders waiting too long, failed
--     background jobs
-- Each notification names the permission needed to see it (RLS), carries a
-- deep link into the dashboard, and is de-duplicated by dedupe_key.
-- Read state and muted categories are per admin.

CREATE TABLE IF NOT EXISTS public.admin_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL CHECK (category IN ('orders', 'payments', 'inventory', 'returns', 'support', 'sales', 'system')),
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'success', 'warning', 'critical')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  body text CHECK (body IS NULL OR char_length(body) <= 600),
  link text CHECK (link IS NULL OR link ~ '^/admin(/|$|\?)'),
  entity_type text,
  entity_id text,
  required_permission text NOT NULL REFERENCES public.admin_permissions(key),
  dedupe_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_notifications_created ON public.admin_notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_notifications_category ON public.admin_notifications (category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_notifications_permission ON public.admin_notifications (required_permission);

CREATE TABLE IF NOT EXISTS public.admin_notification_reads (
  notification_id uuid NOT NULL REFERENCES public.admin_notifications(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_admin_notification_reads_user ON public.admin_notification_reads (user_id);

CREATE TABLE IF NOT EXISTS public.admin_notification_preferences (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('orders', 'payments', 'inventory', 'returns', 'support', 'sales', 'system')),
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, category)
);

ALTER TABLE public.admin_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_notification_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_notification_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_notifications, public.admin_notification_reads,
  public.admin_notification_preferences FROM anon, authenticated;
GRANT SELECT ON public.admin_notifications, public.admin_notification_reads,
  public.admin_notification_preferences TO authenticated;
DROP POLICY IF EXISTS "Admins read permitted notifications" ON public.admin_notifications;
CREATE POLICY "Admins read permitted notifications" ON public.admin_notifications FOR SELECT TO authenticated
  USING (public.admin_has_permission(required_permission));
DROP POLICY IF EXISTS "Admins read own notification reads" ON public.admin_notification_reads;
CREATE POLICY "Admins read own notification reads" ON public.admin_notification_reads FOR SELECT TO authenticated
  USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Admins read own notification preferences" ON public.admin_notification_preferences;
CREATE POLICY "Admins read own notification preferences" ON public.admin_notification_preferences FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- Live delivery (Supabase Realtime applies the SELECT policy per subscriber).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
                     AND schemaname = 'public' AND tablename = 'admin_notifications') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.admin_notifications;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Writer
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_notify(
  p_category text, p_severity text, p_title text, p_body text, p_link text,
  p_permission text, p_entity_type text DEFAULT NULL, p_entity_id text DEFAULT NULL,
  p_dedupe_key text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO admin_notifications (category, severity, title, body, link, required_permission,
    entity_type, entity_id, dedupe_key)
  VALUES (p_category, p_severity, left(p_title, 160), left(p_body, 600), p_link, p_permission,
    p_entity_type, p_entity_id, p_dedupe_key)
  ON CONFLICT (dedupe_key) DO NOTHING;
EXCEPTION WHEN others THEN
  -- A notification must never break the business write that triggered it.
  RAISE WARNING 'admin_notify failed: %', SQLERRM;
END;
$$;

CREATE OR REPLACE FUNCTION public.fmt_egp(p_amount bigint)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$ SELECT 'EGP ' || to_char(COALESCE(p_amount, 0), 'FM999,999,999,990') $$;

-- ---------------------------------------------------------------------------
-- Event triggers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_new_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_notify('orders', 'info', 'New order ' || NEW.order_number,
    fmt_egp(NEW.total) || ' · ' || initcap(NEW.delivery_method) || ' delivery · ' || COALESCE(NEW.governorate, NEW.city, ''),
    '/admin/orders/' || NEW.id, 'orders.view', 'order', NEW.id::text, 'order:' || NEW.id);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS notify_new_order ON public.orders;
CREATE TRIGGER notify_new_order AFTER INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.notify_new_order();

CREATE OR REPLACE FUNCTION public.notify_payment_attempt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_number text := (SELECT order_number FROM orders WHERE id = NEW.order_id);
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;
  IF NEW.status = 'captured' THEN
    PERFORM admin_notify('payments', 'success', 'Payment received · ' || v_number,
      fmt_egp(NEW.amount) || ' collected (' || upper(NEW.provider) || ')',
      '/admin/orders/' || NEW.order_id, 'orders.view', 'order', NEW.order_id::text,
      'payment:' || NEW.id || ':captured');
  ELSIF NEW.status = 'failed' THEN
    PERFORM admin_notify('payments', 'warning', 'Payment failed · ' || v_number,
      fmt_egp(NEW.amount) || ' was not collected (' || upper(NEW.provider) || ')',
      '/admin/orders/' || NEW.order_id, 'orders.view', 'order', NEW.order_id::text,
      'payment:' || NEW.id || ':failed');
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS notify_payment_attempt ON public.payment_attempts;
CREATE TRIGGER notify_payment_attempt AFTER INSERT OR UPDATE OF status ON public.payment_attempts
  FOR EACH ROW EXECUTE FUNCTION public.notify_payment_attempt();

CREATE OR REPLACE FUNCTION public.notify_return_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_notify('returns', 'warning',
    CASE NEW.type WHEN 'cancellation' THEN 'Cancellation requested · ' ELSE 'Return requested · ' END
      || COALESCE((SELECT order_number FROM orders WHERE id = NEW.order_id), ''),
    left(NEW.reason, 200), '/admin/returns?request=' || NEW.id, 'returns.view',
    'return', NEW.id::text, 'return:' || NEW.id);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS notify_return_request ON public.order_return_requests;
CREATE TRIGGER notify_return_request AFTER INSERT ON public.order_return_requests
  FOR EACH ROW EXECUTE FUNCTION public.notify_return_request();

CREATE OR REPLACE FUNCTION public.notify_refund()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_number text := (SELECT order_number FROM orders WHERE id = NEW.order_id);
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM admin_notify('returns', 'warning', 'Refund awaiting verification · ' || v_number,
      fmt_egp(NEW.amount) || ' via ' || replace(COALESCE(NEW.method, 'unspecified'), '_', ' '),
      '/admin/orders/' || NEW.order_id, 'orders.refund', 'refund', NEW.id::text, 'refund:' || NEW.id || ':created');
  ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('completed', 'failed') THEN
    PERFORM admin_notify('returns', CASE NEW.status WHEN 'completed' THEN 'success' ELSE 'critical' END,
      CASE NEW.status WHEN 'completed' THEN 'Refund verified · ' ELSE 'Refund failed · ' END || v_number,
      fmt_egp(NEW.amount) || COALESCE(' · ref ' || NEW.provider_refund_id, '') || COALESCE(' · ' || NEW.failure_reason, ''),
      '/admin/orders/' || NEW.order_id, 'orders.view', 'refund', NEW.id::text, 'refund:' || NEW.id || ':' || NEW.status);
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS notify_refund ON public.refunds;
CREATE TRIGGER notify_refund AFTER INSERT OR UPDATE OF status ON public.refunds
  FOR EACH ROW EXECUTE FUNCTION public.notify_refund();

CREATE OR REPLACE FUNCTION public.notify_contact_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_notify('support', 'info', 'New message: ' || left(NEW.subject, 120),
    'From ' || left(NEW.name, 80), '/admin/support?tab=messages', 'support.view',
    'contact_message', NEW.id::text, 'contact:' || NEW.id);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS notify_contact_message ON public.contact_messages;
CREATE TRIGGER notify_contact_message AFTER INSERT ON public.contact_messages
  FOR EACH ROW EXECUTE FUNCTION public.notify_contact_message();

CREATE OR REPLACE FUNCTION public.notify_support_ticket()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_notify('support', CASE WHEN NEW.priority IN ('high', 'urgent') THEN 'warning' ELSE 'info' END,
    'Support ticket ' || NEW.ticket_number || ': ' || left(NEW.subject, 100),
    initcap(COALESCE(NEW.category, 'general')) || COALESCE(' · priority ' || NEW.priority, ''),
    '/admin/support?tab=tickets&ticket=' || NEW.id, 'support.view', 'support_ticket', NEW.id::text,
    'ticket:' || NEW.id);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS notify_support_ticket ON public.support_tickets;
CREATE TRIGGER notify_support_ticket AFTER INSERT ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.notify_support_ticket();

CREATE OR REPLACE FUNCTION public.notify_stock_level()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text;
  v_threshold integer := COALESCE(NEW.low_stock_threshold, 5);
BEGIN
  IF NEW.stock_quantity >= OLD.stock_quantity THEN
    RETURN NULL;
  END IF;
  SELECT name INTO v_name FROM products WHERE id = NEW.product_id AND status = 'active';
  IF v_name IS NULL THEN
    RETURN NULL;
  END IF;
  IF NEW.stock_quantity = 0 THEN
    PERFORM admin_notify('inventory', 'critical', 'Out of stock: ' || v_name || ' (' || NEW.size || ')',
      'Customers can no longer buy this size.', '/admin/inventory?product=' || NEW.product_id,
      'inventory.view', 'product', NEW.product_id,
      'oos:' || NEW.product_id || ':' || NEW.size || ':' || to_char(now(), 'YYYY-MM-DD'));
  ELSIF NEW.stock_quantity <= v_threshold AND OLD.stock_quantity > v_threshold THEN
    PERFORM admin_notify('inventory', 'warning', 'Low stock: ' || v_name || ' (' || NEW.size || ')',
      NEW.stock_quantity || ' left (threshold ' || v_threshold || ')',
      '/admin/inventory?product=' || NEW.product_id, 'inventory.view', 'product', NEW.product_id,
      'low:' || NEW.product_id || ':' || NEW.size || ':' || to_char(now(), 'YYYY-MM-DD'));
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS notify_stock_level ON public.product_inventory;
CREATE TRIGGER notify_stock_level AFTER UPDATE OF stock_quantity ON public.product_inventory
  FOR EACH ROW EXECUTE FUNCTION public.notify_stock_level();

CREATE OR REPLACE FUNCTION public.notify_unusual_stock_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.reason IN ('manual_adjustment', 'correction', 'damaged', 'lost')
     AND (abs(NEW.delta) >= 20 OR (NEW.previous_quantity >= 10 AND abs(NEW.delta) * 2 >= NEW.previous_quantity)) THEN
    PERFORM admin_notify('inventory', 'warning',
      'Large stock change: ' || COALESCE(NEW.product_name, NEW.product_id) || ' (' || NEW.size || ')',
      NEW.previous_quantity || ' → ' || NEW.new_quantity || ' (' || replace(NEW.reason, '_', ' ') || ')'
        || COALESCE(' by ' || NEW.actor_email, ''),
      '/admin/inventory?product=' || NEW.product_id || '&tab=history', 'inventory.view',
      'product', NEW.product_id, 'movement:' || NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS notify_unusual_stock_change ON public.inventory_movements;
CREATE TRIGGER notify_unusual_stock_change AFTER INSERT ON public.inventory_movements
  FOR EACH ROW EXECUTE FUNCTION public.notify_unusual_stock_change();

CREATE OR REPLACE FUNCTION public.notify_email_failure()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'failed' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'failed') THEN
    PERFORM admin_notify('system', 'warning', 'Email delivery failing',
      'Latest failure: ' || NEW.email_type || COALESCE(' — ' || left(NEW.error_message, 200), ''),
      '/admin/system', 'system.view', 'email_log', NEW.id::text,
      'email-failed:' || to_char(date_trunc('hour', now()), 'YYYY-MM-DD"T"HH24'));
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS notify_email_failure ON public.email_logs;
CREATE TRIGGER notify_email_failure AFTER INSERT OR UPDATE OF status ON public.email_logs
  FOR EACH ROW EXECUTE FUNCTION public.notify_email_failure();

-- ---------------------------------------------------------------------------
-- Periodic checks (pg_cron, hourly)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_run_alert_checks()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_before integer := (SELECT count(*) FROM admin_notifications);
  v_day text := to_char(now(), 'YYYY-MM-DD');
  v_orders_24h integer;
  v_avg_daily numeric;
  v_last_order timestamptz;
  v_stale integer;
  v_failed_jobs integer := 0;
  r record;
BEGIN
  -- Demand spike per product: units in the last 24h vs the prior 28-day daily average.
  FOR r IN
    SELECT oi.product_id, max(oi.product_name) AS name,
      sum(oi.quantity) FILTER (WHERE o.placed_at >= now() - interval '24 hours') AS recent,
      COALESCE(sum(oi.quantity) FILTER (WHERE o.placed_at < now() - interval '24 hours'), 0) / 28.0 AS baseline
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE o.placed_at >= now() - interval '29 days' AND o.status <> 'cancelled'
    GROUP BY oi.product_id
    HAVING sum(oi.quantity) FILTER (WHERE o.placed_at >= now() - interval '24 hours') >=
      GREATEST(5, 3 * COALESCE(sum(oi.quantity) FILTER (WHERE o.placed_at < now() - interval '24 hours'), 0) / 28.0)
  LOOP
    PERFORM admin_notify('sales', 'info', 'High demand: ' || r.name,
      r.recent || ' units in 24h (usual ≈ ' || round(r.baseline, 1) || '/day). Check stock.',
      '/admin/products/' || r.product_id, 'products.view', 'product', r.product_id,
      'demand:' || r.product_id || ':' || v_day);
  END LOOP;

  -- Store-wide order volume.
  SELECT count(*) FILTER (WHERE placed_at >= now() - interval '24 hours'),
         count(*) FILTER (WHERE placed_at < now() - interval '24 hours' AND placed_at >= now() - interval '29 days') / 28.0,
         max(placed_at)
  INTO v_orders_24h, v_avg_daily, v_last_order
  FROM orders WHERE status <> 'cancelled' AND placed_at >= now() - interval '29 days';
  IF v_orders_24h >= GREATEST(5, 3 * v_avg_daily) THEN
    PERFORM admin_notify('sales', 'info', 'Order volume spike',
      v_orders_24h || ' orders in 24h (usual ≈ ' || round(v_avg_daily, 1) || '/day).',
      '/admin/orders', 'dashboard.view', NULL, NULL, 'volume-spike:' || v_day);
  END IF;
  IF v_avg_daily >= 1 AND (v_last_order IS NULL OR v_last_order < now() - interval '72 hours') THEN
    PERFORM admin_notify('sales', 'warning', 'No orders in 3 days',
      'Usually ≈ ' || round(v_avg_daily, 1) || ' orders/day. Check checkout and payments.',
      '/admin/system', 'dashboard.view', NULL, NULL, 'volume-drop:' || v_day);
  END IF;

  SELECT count(*) INTO v_stale FROM orders WHERE status = 'placed' AND placed_at < now() - interval '48 hours';
  IF v_stale > 0 THEN
    PERFORM admin_notify('orders', 'warning', v_stale || ' order(s) waiting over 48 hours',
      'Placed orders have not been confirmed yet.', '/admin/orders?status=placed', 'orders.view',
      NULL, NULL, 'stale-orders:' || v_day);
  END IF;

  IF to_regclass('cron.job_run_details') IS NOT NULL THEN
    EXECUTE $q$SELECT count(*) FROM cron.job_run_details
               WHERE status = 'failed' AND start_time >= now() - interval '1 hour'$q$ INTO v_failed_jobs;
    IF v_failed_jobs > 0 THEN
      PERFORM admin_notify('system', 'critical', 'Background job failures',
        v_failed_jobs || ' scheduled job run(s) failed in the last hour.', '/admin/system', 'system.view',
        NULL, NULL, 'cron-failed:' || to_char(date_trunc('hour', now()), 'YYYY-MM-DD"T"HH24'));
    END IF;
  END IF;

  DELETE FROM admin_notifications WHERE created_at < now() - interval '180 days';
  RETURN (SELECT count(*) FROM admin_notifications) - v_before;
END;
$$;

DO $$
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RAISE NOTICE 'pg_cron is not installed; admin alert checks were not scheduled';
    RETURN;
  END IF;
  PERFORM cron.schedule('admin-alert-checks', '7 * * * *', $job$SELECT public.admin_run_alert_checks()$job$);
END $$;

-- ---------------------------------------------------------------------------
-- Reader RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_notifications(
  p_limit integer DEFAULT 30, p_before timestamptz DEFAULT NULL, p_category text DEFAULT NULL,
  p_unread_only boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM admin_users WHERE user_id = v_uid) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM (
      SELECT n.id, n.category, n.severity, n.title, n.body, n.link, n.entity_type, n.entity_id, n.created_at,
        (r.read_at IS NOT NULL) AS read
      FROM admin_notifications n
      LEFT JOIN admin_notification_reads r ON r.notification_id = n.id AND r.user_id = v_uid
      WHERE admin_has_permission(n.required_permission)
        AND (p_category IS NULL OR n.category = p_category)
        AND (p_before IS NULL OR n.created_at < p_before)
        AND (NOT p_unread_only OR r.read_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM admin_notification_preferences pf
                        WHERE pf.user_id = v_uid AND pf.category = n.category AND NOT pf.enabled)
      ORDER BY n.created_at DESC
      LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100)) x), '[]'::jsonb),
    'unread', (SELECT count(*) FROM admin_notifications n
      WHERE admin_has_permission(n.required_permission)
        AND n.created_at >= now() - interval '90 days'
        AND NOT EXISTS (SELECT 1 FROM admin_notification_reads r WHERE r.notification_id = n.id AND r.user_id = v_uid)
        AND NOT EXISTS (SELECT 1 FROM admin_notification_preferences pf
                        WHERE pf.user_id = v_uid AND pf.category = n.category AND NOT pf.enabled))
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_mark_notifications_read(p_ids uuid[] DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_count integer;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM admin_users WHERE user_id = v_uid) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  INSERT INTO admin_notification_reads (notification_id, user_id)
  SELECT n.id, v_uid FROM admin_notifications n
  WHERE (p_ids IS NULL OR n.id = ANY (p_ids)) AND admin_has_permission(n.required_permission)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_notification_preference(p_category text, p_enabled boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM admin_users WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  INSERT INTO admin_notification_preferences (user_id, category, enabled)
  VALUES (auth.uid(), p_category, COALESCE(p_enabled, true))
  ON CONFLICT (user_id, category) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now();
END;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.notify_new_order()', 'public.notify_payment_attempt()', 'public.notify_return_request()',
    'public.notify_refund()', 'public.notify_contact_message()', 'public.notify_support_ticket()',
    'public.notify_stock_level()', 'public.notify_unusual_stock_change()', 'public.notify_email_failure()',
    'public.admin_notify(text, text, text, text, text, text, text, text, text)',
    'public.admin_run_alert_checks()']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'public.admin_list_notifications(integer, timestamptz, text, boolean)',
    'public.admin_mark_notifications_read(uuid[])',
    'public.admin_set_notification_preference(text, boolean)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.admin_run_alert_checks() TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_notify(text, text, text, text, text, text, text, text, text) TO service_role;
