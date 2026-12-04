-- Migration 080: first-party storefront events for conversion analytics.
--
-- Conversion rates, most-viewed products and funnel drop-off cannot be
-- computed from orders alone. The storefront (only for visitors who granted
-- analytics consent) sends page_view / product_view / add_to_cart /
-- begin_checkout / purchase events through track_storefront_events().
--
-- Privacy: no IP address, user agent, email or free text is stored. A
-- random per-tab session id and a device class are kept; customer_id comes
-- from the verified session (auth.uid()), never from the payload. Events are
-- deleted after 400 days.
-- Integrity: product ids must exist, a purchase must reference a real order
-- placed in the last 2 hours and is accepted once per order; values are
-- priced server-side; each session is capped at 600 events per hour.

CREATE TABLE IF NOT EXISTS public.storefront_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type text NOT NULL CHECK (event_type IN ('page_view', 'product_view', 'add_to_cart', 'begin_checkout', 'purchase')),
  session_id uuid NOT NULL,
  customer_id uuid,
  product_id text,
  order_id uuid,
  quantity integer CHECK (quantity IS NULL OR quantity BETWEEN 1 AND 100),
  value integer CHECK (value IS NULL OR value >= 0),
  path text CHECK (path IS NULL OR char_length(path) <= 300),
  referrer_host text CHECK (referrer_host IS NULL OR char_length(referrer_host) <= 120),
  utm_source text CHECK (utm_source IS NULL OR char_length(utm_source) <= 80),
  utm_medium text CHECK (utm_medium IS NULL OR char_length(utm_medium) <= 80),
  utm_campaign text CHECK (utm_campaign IS NULL OR char_length(utm_campaign) <= 80),
  device text CHECK (device IS NULL OR device IN ('mobile', 'tablet', 'desktop')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_storefront_events_created ON public.storefront_events (created_at);
CREATE INDEX IF NOT EXISTS idx_storefront_events_type_created ON public.storefront_events (event_type, created_at);
CREATE INDEX IF NOT EXISTS idx_storefront_events_product ON public.storefront_events (product_id, event_type, created_at)
  WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_storefront_events_session ON public.storefront_events (session_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS storefront_events_one_purchase_per_order
  ON public.storefront_events (order_id) WHERE event_type = 'purchase';

ALTER TABLE public.storefront_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.storefront_events FROM anon, authenticated;
GRANT SELECT ON public.storefront_events TO authenticated;
DROP POLICY IF EXISTS "Analysts read storefront events" ON public.storefront_events;
CREATE POLICY "Analysts read storefront events" ON public.storefront_events FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('analytics.view')));

CREATE OR REPLACE FUNCTION public.track_storefront_events(p_events jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event jsonb;
  v_type text;
  v_session uuid;
  v_product text;
  v_order uuid;
  v_qty integer;
  v_value integer;
  v_accepted integer := 0;
  v_recent integer;
BEGIN
  IF p_events IS NULL OR jsonb_typeof(p_events) <> 'array' OR jsonb_array_length(p_events) = 0 THEN
    RETURN 0;
  END IF;
  IF jsonb_array_length(p_events) > 20 THEN
    RAISE EXCEPTION 'At most 20 events per batch' USING ERRCODE = 'P0001';
  END IF;

  FOR v_event IN SELECT * FROM jsonb_array_elements(p_events) LOOP
    BEGIN
      v_type := v_event->>'type';
      v_session := (v_event->>'session_id')::uuid;
    EXCEPTION WHEN others THEN
      CONTINUE;
    END;
    IF v_session IS NULL OR v_type IS NULL
       OR v_type NOT IN ('page_view', 'product_view', 'add_to_cart', 'begin_checkout', 'purchase') THEN
      CONTINUE;
    END IF;

    SELECT count(*) INTO v_recent FROM storefront_events
    WHERE session_id = v_session AND created_at > now() - interval '1 hour';
    IF v_recent >= 600 THEN
      CONTINUE;
    END IF;

    v_product := NULLIF(left(v_event->>'product_id', 120), '');
    IF v_product IS NOT NULL AND NOT EXISTS (SELECT 1 FROM products WHERE id = v_product) THEN
      CONTINUE;
    END IF;
    IF v_type IN ('product_view', 'add_to_cart') AND v_product IS NULL THEN
      CONTINUE;
    END IF;

    v_qty := NULL;
    v_value := NULL;
    v_order := NULL;
    IF v_type = 'add_to_cart' THEN
      v_qty := CASE WHEN (v_event->>'quantity') ~ '^[0-9]{1,3}$'
        THEN LEAST(GREATEST((v_event->>'quantity')::integer, 1), 100) ELSE 1 END;
      v_value := v_qty * (SELECT price FROM products WHERE id = v_product);
    ELSIF v_type = 'purchase' THEN
      BEGIN
        v_order := (v_event->>'order_id')::uuid;
      EXCEPTION WHEN others THEN
        CONTINUE;
      END;
      SELECT total INTO v_value FROM orders WHERE id = v_order AND placed_at > now() - interval '2 hours';
      IF NOT FOUND THEN
        CONTINUE;
      END IF;
    END IF;

    INSERT INTO storefront_events (event_type, session_id, customer_id, product_id, order_id, quantity, value,
      path, referrer_host, utm_source, utm_medium, utm_campaign, device)
    VALUES (v_type, v_session, auth.uid(), v_product, v_order, v_qty, v_value,
      NULLIF(left(split_part(split_part(v_event->>'path', '?', 1), '#', 1), 300), ''),
      NULLIF(left(lower(v_event->>'referrer_host'), 120), ''),
      NULLIF(left(lower(v_event->>'utm_source'), 80), ''),
      NULLIF(left(lower(v_event->>'utm_medium'), 80), ''),
      NULLIF(left(lower(v_event->>'utm_campaign'), 80), ''),
      CASE WHEN v_event->>'device' IN ('mobile', 'tablet', 'desktop') THEN v_event->>'device' END)
    ON CONFLICT DO NOTHING;
    IF FOUND THEN
      v_accepted := v_accepted + 1;
    END IF;
  END LOOP;
  RETURN v_accepted;
END;
$$;

CREATE OR REPLACE FUNCTION public.purge_old_storefront_events()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  DELETE FROM storefront_events WHERE created_at < now() - interval '400 days';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

DO $$
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RAISE NOTICE 'pg_cron is not installed; event retention was not scheduled';
    RETURN;
  END IF;
  PERFORM cron.schedule('purge-storefront-events', '23 3 * * *', $job$SELECT public.purge_old_storefront_events()$job$);
END $$;

REVOKE ALL ON FUNCTION public.track_storefront_events(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.track_storefront_events(jsonb) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.purge_old_storefront_events() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_old_storefront_events() TO service_role;
