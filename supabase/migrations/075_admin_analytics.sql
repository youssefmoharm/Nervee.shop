-- Migration 075: analytics, finance, customer intelligence, search, activity
-- and system-health RPCs for the admin control center.
--
-- Every function is SECURITY DEFINER, checks the caller's permission first,
-- aggregates on the server and returns raw sums; derived figures (net sales,
-- AOV, conversion, margins, period-over-period change) are computed by
-- src/lib/admin/metrics.ts so the screens, exports and tests share one
-- implementation of each formula (documented in ADMIN_DASHBOARD_DOCUMENTATION.md).
--
-- Definitions used throughout:
--   * Period membership: orders by placed_at, refunds by verified_at,
--     payments by created_at, expenses by incurred_on, events by created_at.
--   * Valid order: status <> 'cancelled'.
--   * Kept order (product / profit views): status NOT IN ('cancelled', 'refunded').
--   * Customer: one person per lower(email) across orders, merged with
--     registered accounts.

-- ---------------------------------------------------------------------------
-- Helpers (not callable through the API)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_require_any(p_permissions text[])
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM unnest(p_permissions) p WHERE admin_has_permission(p)) THEN
    RAISE EXCEPTION 'Permission denied: one of % required', array_to_string(p_permissions, ', ') USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_safe_tz(p_tz text)
RETURNS text
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  PERFORM now() AT TIME ZONE p_tz;
  RETURN p_tz;
EXCEPTION WHEN others THEN
  RETURN 'Africa/Cairo';
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_check_range(p_from timestamptz, p_to timestamptz)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN
    RAISE EXCEPTION 'Invalid date range' USING ERRCODE = 'P0001';
  END IF;
  IF p_to - p_from > interval '3700 days' THEN
    RAISE EXCEPTION 'Date range too long (max 10 years)' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

-- Raw sums for one period.
CREATE OR REPLACE FUNCTION public.admin_period_metrics(p_from timestamptz, p_to timestamptz, p_include_costs boolean)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH o AS (
    SELECT * FROM orders WHERE placed_at >= p_from AND placed_at < p_to
  ), v AS (
    SELECT * FROM o WHERE status <> 'cancelled'
  ), items AS (
    SELECT oi.id, oi.quantity, oi.subtotal, v.status AS order_status
    FROM order_items oi JOIN v ON v.id = oi.order_id
  ), costs AS (
    SELECT COALESCE(sum(c.unit_cost::bigint * i.quantity), 0) AS cogs,
      COALESCE(sum(i.quantity) FILTER (WHERE c.order_item_id IS NOT NULL), 0) AS costed_units,
      COALESCE(sum(i.quantity) FILTER (WHERE c.source = 'backfill_current_cost'), 0) AS backfilled_units,
      COALESCE(sum(i.quantity), 0) AS kept_units,
      COALESCE(sum(i.subtotal) FILTER (WHERE c.order_item_id IS NULL), 0) AS uncosted_sales
    FROM items i LEFT JOIN order_item_costs c ON c.order_item_id = i.id
    WHERE i.order_status <> 'refunded'
  ), refs AS (
    SELECT count(*) AS n, COALESCE(sum(amount), 0) AS amount FROM refunds
    WHERE status = 'completed' AND verified_at >= p_from AND verified_at < p_to
  ), buyers AS (
    SELECT DISTINCT lower(trim(email)) AS e FROM v
  ), firsts AS (
    SELECT lower(trim(email)) AS e, min(placed_at) AS first_at FROM orders
    WHERE status <> 'cancelled' AND lower(trim(email)) IN (SELECT e FROM buyers) GROUP BY 1
  ), sess AS (
    SELECT count(DISTINCT session_id) AS sessions,
      count(DISTINCT session_id) FILTER (WHERE event_type = 'purchase') AS purchase_sessions
    FROM storefront_events WHERE created_at >= p_from AND created_at < p_to
  )
  SELECT jsonb_build_object(
    'orders', (SELECT count(*) FROM v),
    'orders_placed', (SELECT count(*) FROM o),
    'gross_sales', (SELECT COALESCE(sum(subtotal), 0) FROM v),
    'discounts', (SELECT COALESCE(sum(discount_amount), 0) FROM v),
    'shipping', (SELECT COALESCE(sum(shipping_cost), 0) FROM v),
    'total_revenue', (SELECT COALESCE(sum(total), 0) FROM v),
    'refunds', refs.amount,
    'refunds_count', refs.n,
    'units', (SELECT COALESCE(sum(quantity), 0) FROM items),
    'customers', (SELECT count(*) FROM buyers),
    'new_customers', (SELECT count(*) FROM firsts WHERE first_at >= p_from),
    'pending', (SELECT count(*) FROM o WHERE status IN ('placed', 'processing', 'shipped')),
    'completed', (SELECT count(*) FROM o WHERE status = 'delivered'),
    'cancelled', (SELECT count(*) FROM o WHERE status = 'cancelled'),
    'refunded_orders', (SELECT count(*) FROM o WHERE status = 'refunded'),
    'discounted_orders', (SELECT count(*) FROM v WHERE discount_code IS NOT NULL OR discount_amount > 0),
    'collected', (SELECT COALESCE(sum(amount), 0) FROM payment_attempts
      WHERE status IN ('captured', 'partially_refunded', 'refunded') AND created_at >= p_from AND created_at < p_to),
    'sessions', sess.sessions,
    'purchase_sessions', sess.purchase_sessions,
    'cogs', CASE WHEN p_include_costs THEN costs.cogs END,
    'costed_units', CASE WHEN p_include_costs THEN costs.costed_units END,
    'backfilled_units', CASE WHEN p_include_costs THEN costs.backfilled_units END,
    'kept_units', CASE WHEN p_include_costs THEN costs.kept_units END,
    'uncosted_sales', CASE WHEN p_include_costs THEN costs.uncosted_sales END
  )
  FROM refs, sess, costs;
$$;

-- Customers (one row per person; see header).
CREATE OR REPLACE FUNCTION public.admin_customer_base()
RETURNS TABLE (email_key text, customer_id uuid, name text, email text, phone text, governorate text,
  city text, registered_at timestamptz, orders integer, kept_orders integer, cancelled_orders integer,
  total_spent bigint, first_order_at timestamptz, last_order_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH b AS (
    SELECT lower(trim(o.email)) AS email_key,
      (array_agg(o.customer_id ORDER BY o.placed_at DESC) FILTER (WHERE o.customer_id IS NOT NULL))[1] AS customer_id,
      (array_agg(trim(o.first_name || ' ' || o.last_name) ORDER BY o.placed_at DESC))[1] AS name,
      (array_agg(o.email ORDER BY o.placed_at DESC))[1] AS email,
      (array_agg(o.phone ORDER BY o.placed_at DESC))[1] AS phone,
      (array_agg(o.governorate ORDER BY o.placed_at DESC))[1] AS governorate,
      (array_agg(o.city ORDER BY o.placed_at DESC))[1] AS city,
      count(*) FILTER (WHERE o.status <> 'cancelled')::integer AS orders,
      count(*) FILTER (WHERE o.status NOT IN ('cancelled', 'refunded'))::integer AS kept_orders,
      count(*) FILTER (WHERE o.status = 'cancelled')::integer AS cancelled_orders,
      COALESCE(sum(o.total) FILTER (WHERE o.status NOT IN ('cancelled', 'refunded')), 0)::bigint AS total_spent,
      min(o.placed_at) FILTER (WHERE o.status <> 'cancelled') AS first_order_at,
      max(o.placed_at) FILTER (WHERE o.status <> 'cancelled') AS last_order_at
    FROM orders o GROUP BY lower(trim(o.email))
  )
  SELECT COALESCE(b.email_key, lower(trim(c.email))), COALESCE(c.id, b.customer_id),
    COALESCE(NULLIF(trim(COALESCE(c.first_name, '') || ' ' || COALESCE(c.last_name, '')), ''), b.name),
    COALESCE(b.email, c.email), COALESCE(NULLIF(c.phone, ''), b.phone), b.governorate, COALESCE(b.city, c.city),
    c.created_at, COALESCE(b.orders, 0), COALESCE(b.kept_orders, 0), COALESCE(b.cancelled_orders, 0),
    COALESCE(b.total_spent, 0), b.first_order_at, b.last_order_at
  FROM b FULL OUTER JOIN customers c ON lower(trim(c.email)) = b.email_key;
$$;

CREATE OR REPLACE FUNCTION public.customer_matches_rules(p_rules jsonb, p_orders integer, p_spent bigint,
  p_first timestamptz, p_last timestamptz, p_cancelled integer, p_registered boolean, p_governorate text)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT (p_rules->>'min_orders' IS NULL OR p_orders >= (p_rules->>'min_orders')::integer)
    AND (p_rules->>'max_orders' IS NULL OR p_orders <= (p_rules->>'max_orders')::integer)
    AND (p_rules->>'min_spent' IS NULL OR p_spent >= (p_rules->>'min_spent')::bigint)
    AND (p_rules->>'max_spent' IS NULL OR p_spent <= (p_rules->>'max_spent')::bigint)
    AND (p_rules->>'first_order_within_days' IS NULL OR (p_first IS NOT NULL
         AND p_first >= now() - make_interval(days => (p_rules->>'first_order_within_days')::integer)))
    AND (p_rules->>'last_order_within_days' IS NULL OR (p_last IS NOT NULL
         AND p_last >= now() - make_interval(days => (p_rules->>'last_order_within_days')::integer)))
    AND (p_rules->>'no_order_within_days' IS NULL OR p_last IS NULL
         OR p_last < now() - make_interval(days => (p_rules->>'no_order_within_days')::integer))
    AND (p_rules->>'has_cancelled_orders' IS NULL OR ((p_cancelled > 0) = (p_rules->>'has_cancelled_orders')::boolean))
    AND (p_rules->>'registered' IS NULL OR (p_registered = (p_rules->>'registered')::boolean))
    AND (p_rules->>'governorate' IS NULL OR lower(COALESCE(p_governorate, '')) = lower(p_rules->>'governorate'));
$$;

-- ---------------------------------------------------------------------------
-- Overview
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_kpis(p_from timestamptz, p_to timestamptz,
  p_prev_from timestamptz, p_prev_to timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rev boolean := admin_has_permission('analytics.view') OR admin_has_permission('finance.view');
  v_fin boolean := admin_has_permission('finance.view');
  v_cur jsonb;
  v_prev jsonb;
  v_money text[] := ARRAY['gross_sales', 'discounts', 'shipping', 'total_revenue', 'refunds', 'collected'];
BEGIN
  PERFORM admin_require('dashboard.view');
  PERFORM admin_check_range(p_from, p_to);
  PERFORM admin_check_range(p_prev_from, p_prev_to);
  v_cur := admin_period_metrics(p_from, p_to, v_fin);
  v_prev := admin_period_metrics(p_prev_from, p_prev_to, v_fin);
  IF NOT v_rev THEN
    v_cur := v_cur - v_money;
    v_prev := v_prev - v_money;
  END IF;
  RETURN jsonb_build_object(
    'current', v_cur,
    'previous', v_prev,
    'now', jsonb_build_object(
      'open_orders', (SELECT count(*) FROM orders WHERE status IN ('placed', 'processing')),
      'awaiting_confirmation', (SELECT count(*) FROM orders WHERE status = 'placed'),
      'awaiting_shipment', (SELECT count(*) FROM orders WHERE status = 'processing'),
      'in_transit', (SELECT count(*) FROM orders WHERE status = 'shipped'),
      'unpaid_open', (SELECT count(*) FROM orders WHERE payment_status = 'pending' AND status IN ('placed', 'processing', 'shipped')),
      'low_stock_skus', (SELECT count(*) FROM product_inventory pi JOIN products p ON p.id = pi.product_id
        WHERE p.status = 'active' AND pi.stock_quantity > 0 AND pi.stock_quantity <= COALESCE(pi.low_stock_threshold, 5)),
      'out_of_stock_skus', (SELECT count(*) FROM product_inventory pi JOIN products p ON p.id = pi.product_id
        WHERE p.status = 'active' AND pi.stock_quantity = 0),
      'active_products', (SELECT count(*) FROM products WHERE status = 'active'),
      'draft_products', (SELECT count(*) FROM products WHERE status = 'draft'),
      'products_added', (SELECT count(*) FROM products WHERE created_at >= p_from AND created_at < p_to),
      'products_added_previous', (SELECT count(*) FROM products WHERE created_at >= p_prev_from AND created_at < p_prev_to),
      'total_customers', (SELECT count(*) FROM admin_customer_base()),
      'pending_returns', (SELECT count(*) FROM order_return_requests WHERE status = 'pending'),
      'pending_refunds', (SELECT count(*) FROM refunds WHERE status IN ('pending', 'processing')),
      'tracking_since', (SELECT min(created_at) FROM storefront_events)
    ),
    'can_view_revenue', v_rev,
    'can_view_costs', v_fin
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_sales_timeseries(p_from timestamptz, p_to timestamptz,
  p_grain text DEFAULT 'day', p_tz text DEFAULT 'Africa/Cairo')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tz text := admin_safe_tz(p_tz);
  v_result jsonb;
BEGIN
  PERFORM admin_require_any(ARRAY['analytics.view', 'finance.view']);
  PERFORM admin_check_range(p_from, p_to);
  IF p_grain NOT IN ('hour', 'day', 'week', 'month', 'year') THEN
    RAISE EXCEPTION 'Invalid grain %', p_grain USING ERRCODE = 'P0001';
  END IF;
  IF p_grain = 'hour' AND p_to - p_from > interval '8 days' THEN
    RAISE EXCEPTION 'Hourly series are limited to 8 days' USING ERRCODE = 'P0001';
  END IF;

  WITH buckets AS (
    SELECT generate_series(date_trunc(p_grain, p_from AT TIME ZONE v_tz),
      date_trunc(p_grain, (p_to - interval '1 microsecond') AT TIME ZONE v_tz),
      ('1 ' || p_grain)::interval) AS b
  ), v AS (
    SELECT o.*, date_trunc(p_grain, o.placed_at AT TIME ZONE v_tz) AS b FROM orders o
    WHERE o.placed_at >= p_from AND o.placed_at < p_to AND o.status <> 'cancelled'
  ), ord AS (
    SELECT b, count(*) AS orders, sum(subtotal) AS gross_sales, sum(discount_amount) AS discounts,
      sum(shipping_cost) AS shipping, sum(total) AS total_revenue,
      count(DISTINCT lower(trim(email))) AS customers
    FROM v GROUP BY b
  ), units AS (
    SELECT v.b, sum(oi.quantity) AS units FROM order_items oi JOIN v ON v.id = oi.order_id GROUP BY v.b
  ), refs AS (
    SELECT date_trunc(p_grain, verified_at AT TIME ZONE v_tz) AS b, sum(amount) AS refunds FROM refunds
    WHERE status = 'completed' AND verified_at >= p_from AND verified_at < p_to GROUP BY 1
  ), firsts AS (
    SELECT date_trunc(p_grain, first_at AT TIME ZONE v_tz) AS b, count(*) AS new_customers FROM (
      SELECT min(placed_at) AS first_at FROM orders WHERE status <> 'cancelled' GROUP BY lower(trim(email))
    ) f WHERE first_at >= p_from AND first_at < p_to GROUP BY 1
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'bucket', to_char(bk.b, CASE WHEN p_grain = 'hour' THEN 'YYYY-MM-DD"T"HH24:00' ELSE 'YYYY-MM-DD' END),
    'orders', COALESCE(ord.orders, 0), 'units', COALESCE(units.units, 0),
    'gross_sales', COALESCE(ord.gross_sales, 0), 'discounts', COALESCE(ord.discounts, 0),
    'shipping', COALESCE(ord.shipping, 0), 'total_revenue', COALESCE(ord.total_revenue, 0),
    'refunds', COALESCE(refs.refunds, 0), 'customers', COALESCE(ord.customers, 0),
    'new_customers', COALESCE(firsts.new_customers, 0)) ORDER BY bk.b), '[]'::jsonb)
  INTO v_result
  FROM buckets bk
  LEFT JOIN ord ON ord.b = bk.b
  LEFT JOIN units ON units.b = bk.b
  LEFT JOIN refs ON refs.b = bk.b
  LEFT JOIN firsts ON firsts.b = bk.b;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_sales_breakdown(p_from timestamptz, p_to timestamptz,
  p_dimension text, p_limit integer DEFAULT 20)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fin boolean := admin_has_permission('finance.view');
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 500);
  v_rows jsonb;
BEGIN
  PERFORM admin_require_any(ARRAY['analytics.view', 'finance.view']);
  PERFORM admin_check_range(p_from, p_to);

  IF p_dimension IN ('product', 'category', 'collection', 'size', 'color') THEN
    WITH lines AS (
      SELECT oi.order_id, oi.quantity, oi.subtotal,
        CASE p_dimension
          WHEN 'product' THEN COALESCE(oi.product_id, 'deleted:' || oi.product_name)
          WHEN 'category' THEN COALESCE(p.category, 'Unknown')
          WHEN 'collection' THEN COALESCE(p.collection_id, 'none')
          WHEN 'size' THEN oi.size
          ELSE COALESCE(NULLIF(oi.color, ''), 'Unspecified') END AS key,
        CASE p_dimension
          WHEN 'product' THEN COALESCE(p.name, oi.product_name)
          WHEN 'category' THEN COALESCE(p.category, 'Unknown')
          WHEN 'collection' THEN COALESCE(col.name, 'No collection')
          WHEN 'size' THEN oi.size
          ELSE COALESCE(NULLIF(oi.color, ''), 'Unspecified') END AS label,
        c.unit_cost
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      LEFT JOIN products p ON p.id = oi.product_id
      LEFT JOIN collections col ON col.id = p.collection_id
      LEFT JOIN order_item_costs c ON c.order_item_id = oi.id
      WHERE o.placed_at >= p_from AND o.placed_at < p_to AND o.status NOT IN ('cancelled', 'refunded')
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.revenue DESC, r.units DESC), '[]'::jsonb) INTO v_rows FROM (
      SELECT key, max(label) AS label, count(DISTINCT order_id) AS orders, sum(quantity) AS units,
        sum(subtotal) AS revenue,
        CASE WHEN v_fin THEN COALESCE(sum(unit_cost::bigint * quantity), 0) END AS cogs,
        CASE WHEN v_fin THEN COALESCE(sum(quantity) FILTER (WHERE unit_cost IS NOT NULL), 0) END AS costed_units,
        CASE WHEN v_fin THEN COALESCE(sum(subtotal) FILTER (WHERE unit_cost IS NOT NULL), 0) END AS costed_revenue
      FROM lines GROUP BY key ORDER BY sum(subtotal) DESC LIMIT v_limit
    ) r;
  ELSIF p_dimension IN ('payment_method', 'delivery_method', 'governorate', 'city', 'discount_code', 'status') THEN
    SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.revenue DESC, r.orders DESC), '[]'::jsonb) INTO v_rows FROM (
      SELECT key, key AS label, count(*) FILTER (WHERE status <> 'cancelled') AS orders,
        count(*) AS orders_placed,
        count(*) FILTER (WHERE status = 'cancelled') AS cancelled,
        COALESCE(sum(total) FILTER (WHERE status <> 'cancelled'), 0) AS revenue,
        COALESCE(sum(subtotal) FILTER (WHERE status <> 'cancelled'), 0) AS gross_sales,
        COALESCE(sum(discount_amount) FILTER (WHERE status <> 'cancelled'), 0) AS discounts,
        count(DISTINCT lower(trim(email))) FILTER (WHERE status <> 'cancelled') AS customers,
        COALESCE(sum(paid), 0) AS collected
      FROM (
        SELECT o.*, CASE p_dimension
            WHEN 'payment_method' THEN COALESCE(o.payment_provider, 'unknown')
            WHEN 'delivery_method' THEN o.delivery_method
            WHEN 'governorate' THEN COALESCE(NULLIF(trim(o.governorate), ''), 'Unknown')
            WHEN 'city' THEN COALESCE(NULLIF(initcap(trim(o.city)), ''), 'Unknown')
            WHEN 'discount_code' THEN COALESCE(o.discount_code, CASE WHEN o.discount_amount > 0 THEN 'Unattributed' ELSE 'No code' END)
            ELSE o.status END AS key,
          (SELECT COALESCE(sum(pa.amount), 0) FROM payment_attempts pa WHERE pa.order_id = o.id
            AND pa.status IN ('captured', 'partially_refunded', 'refunded')) AS paid
        FROM orders o WHERE o.placed_at >= p_from AND o.placed_at < p_to
      ) x GROUP BY key ORDER BY 6 DESC LIMIT v_limit
    ) r;
  ELSE
    RAISE EXCEPTION 'Unknown dimension %', p_dimension USING ERRCODE = 'P0001';
  END IF;
  RETURN v_rows;
END;
$$;

-- Product performance with period comparison, views and stock cover.
CREATE OR REPLACE FUNCTION public.admin_product_performance(p_from timestamptz, p_to timestamptz,
  p_prev_from timestamptz, p_prev_to timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fin boolean := admin_has_permission('finance.view');
  v_rows jsonb;
BEGIN
  PERFORM admin_require_any(ARRAY['analytics.view', 'products.view']);
  PERFORM admin_check_range(p_from, p_to);
  PERFORM admin_check_range(p_prev_from, p_prev_to);

  WITH cur AS (
    SELECT oi.product_id, sum(oi.quantity) AS units, sum(oi.subtotal) AS revenue,
      count(DISTINCT oi.order_id) AS orders,
      sum(c.unit_cost::bigint * oi.quantity) AS cogs,
      sum(oi.quantity) FILTER (WHERE c.order_item_id IS NOT NULL) AS costed_units,
      sum(oi.subtotal) FILTER (WHERE c.order_item_id IS NOT NULL) AS costed_revenue
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    LEFT JOIN order_item_costs c ON c.order_item_id = oi.id
    WHERE o.placed_at >= p_from AND o.placed_at < p_to AND o.status NOT IN ('cancelled', 'refunded')
    GROUP BY oi.product_id
  ), prev AS (
    SELECT oi.product_id, sum(oi.quantity) AS units, sum(oi.subtotal) AS revenue
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE o.placed_at >= p_prev_from AND o.placed_at < p_prev_to AND o.status NOT IN ('cancelled', 'refunded')
    GROUP BY oi.product_id
  ), ev AS (
    SELECT product_id,
      count(*) FILTER (WHERE event_type = 'product_view') AS views,
      count(DISTINCT session_id) FILTER (WHERE event_type = 'product_view') AS view_sessions,
      count(DISTINCT session_id) FILTER (WHERE event_type = 'add_to_cart') AS cart_sessions
    FROM storefront_events
    WHERE product_id IS NOT NULL AND created_at >= p_from AND created_at < p_to
    GROUP BY product_id
  ), bought AS (
    SELECT oi.product_id, count(DISTINCT e.session_id) AS purchase_sessions
    FROM storefront_events e JOIN order_items oi ON oi.order_id = e.order_id
    WHERE e.event_type = 'purchase' AND e.created_at >= p_from AND e.created_at < p_to
    GROUP BY oi.product_id
  ), rets AS (
    SELECT oi.product_id, count(DISTINCT rr.order_id) AS return_orders
    FROM order_return_requests rr JOIN order_items oi ON oi.order_id = rr.order_id
    WHERE rr.type = 'return' AND rr.status IN ('approved', 'completed')
      AND rr.requested_at >= p_from AND rr.requested_at < p_to
    GROUP BY oi.product_id
  ), stock AS (
    SELECT product_id, sum(stock_quantity) AS available FROM product_inventory GROUP BY product_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'category', p.category, 'status', p.status, 'price', p.price,
      'image', COALESCE(p.gallery[1], (SELECT pc.image FROM product_colors pc WHERE pc.product_id = p.id ORDER BY pc.sort_order LIMIT 1)),
      'created_at', p.created_at,
      'units', COALESCE(cur.units, 0), 'revenue', COALESCE(cur.revenue, 0), 'orders', COALESCE(cur.orders, 0),
      'prev_units', COALESCE(prev.units, 0), 'prev_revenue', COALESCE(prev.revenue, 0),
      'views', COALESCE(ev.views, 0), 'view_sessions', COALESCE(ev.view_sessions, 0),
      'cart_sessions', COALESCE(ev.cart_sessions, 0), 'purchase_sessions', COALESCE(bought.purchase_sessions, 0),
      'return_orders', COALESCE(rets.return_orders, 0), 'available', COALESCE(stock.available, 0),
      'cogs', CASE WHEN v_fin THEN COALESCE(cur.cogs, 0) END,
      'costed_units', CASE WHEN v_fin THEN COALESCE(cur.costed_units, 0) END,
      'costed_revenue', CASE WHEN v_fin THEN COALESCE(cur.costed_revenue, 0) END)
    ORDER BY COALESCE(cur.revenue, 0) DESC, p.name), '[]'::jsonb)
  INTO v_rows
  FROM products p
  LEFT JOIN cur ON cur.product_id = p.id
  LEFT JOIN prev ON prev.product_id = p.id
  LEFT JOIN ev ON ev.product_id = p.id
  LEFT JOIN bought ON bought.product_id = p.id
  LEFT JOIN rets ON rets.product_id = p.id
  LEFT JOIN stock ON stock.product_id = p.id
  WHERE p.status = 'active' OR cur.units IS NOT NULL OR prev.units IS NOT NULL;
  RETURN v_rows;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_product_analytics(p_product_id text, p_from timestamptz, p_to timestamptz,
  p_tz text DEFAULT 'Africa/Cairo')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fin boolean := admin_has_permission('finance.view');
  v_tz text := admin_safe_tz(p_tz);
  v_product products;
BEGIN
  PERFORM admin_require('products.view');
  PERFORM admin_check_range(p_from, p_to);
  SELECT * INTO v_product FROM products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN (
    WITH lines AS (
      SELECT oi.*, o.placed_at, o.status AS order_status, c.unit_cost
      FROM order_items oi JOIN orders o ON o.id = oi.order_id
      LEFT JOIN order_item_costs c ON c.order_item_id = oi.id
      WHERE oi.product_id = p_product_id AND o.status NOT IN ('cancelled', 'refunded')
    ), inrange AS (
      SELECT * FROM lines WHERE placed_at >= p_from AND placed_at < p_to
    ), ev AS (
      SELECT count(*) FILTER (WHERE event_type = 'product_view') AS views,
        count(DISTINCT session_id) FILTER (WHERE event_type = 'product_view') AS view_sessions,
        count(DISTINCT session_id) FILTER (WHERE event_type = 'add_to_cart') AS cart_sessions
      FROM storefront_events WHERE product_id = p_product_id AND created_at >= p_from AND created_at < p_to
    ), cat AS (
      SELECT count(DISTINCT p.id) AS products, COALESCE(sum(oi.quantity), 0) AS units, COALESCE(sum(oi.subtotal), 0) AS revenue
      FROM products p
      LEFT JOIN order_items oi ON oi.product_id = p.id
        AND EXISTS (SELECT 1 FROM orders o WHERE o.id = oi.order_id AND o.placed_at >= p_from
          AND o.placed_at < p_to AND o.status NOT IN ('cancelled', 'refunded'))
      WHERE p.category = v_product.category AND p.status = 'active'
    )
    SELECT jsonb_build_object(
      'product', jsonb_build_object('id', v_product.id, 'name', v_product.name, 'sku', v_product.sku,
        'category', v_product.category, 'price', v_product.price, 'status', v_product.status,
        'created_at', v_product.created_at,
        'unit_cost', CASE WHEN v_fin THEN (SELECT unit_cost FROM product_costs WHERE product_id = p_product_id) END),
      'totals', (SELECT jsonb_build_object('units', COALESCE(sum(quantity), 0), 'revenue', COALESCE(sum(subtotal), 0),
          'orders', count(DISTINCT order_id),
          'cogs', CASE WHEN v_fin THEN COALESCE(sum(unit_cost::bigint * quantity), 0) END,
          'costed_units', CASE WHEN v_fin THEN COALESCE(sum(quantity) FILTER (WHERE unit_cost IS NOT NULL), 0) END)
        FROM inrange),
      'lifetime', (SELECT jsonb_build_object('units', COALESCE(sum(quantity), 0), 'revenue', COALESCE(sum(subtotal), 0),
          'orders', count(DISTINCT order_id)) FROM lines),
      'events', (SELECT to_jsonb(ev) FROM ev),
      'purchase_sessions', (SELECT count(DISTINCT e.session_id) FROM storefront_events e
        JOIN order_items oi ON oi.order_id = e.order_id AND oi.product_id = p_product_id
        WHERE e.event_type = 'purchase' AND e.created_at >= p_from AND e.created_at < p_to),
      'returns', (SELECT jsonb_build_object(
          'orders_with_product', (SELECT count(DISTINCT order_id) FROM inrange),
          'return_requests', count(DISTINCT rr.id),
          'completed_returns', count(DISTINCT rr.id) FILTER (WHERE rr.status = 'completed'))
        FROM order_return_requests rr
        WHERE rr.type = 'return' AND rr.order_id IN (SELECT order_id FROM inrange)),
      'inventory', COALESCE((SELECT jsonb_agg(jsonb_build_object('size', pi.size, 'available', pi.stock_quantity,
          'threshold', COALESCE(pi.low_stock_threshold, 5),
          'reserved', COALESCE((SELECT sum(oi.quantity) FROM order_items oi JOIN orders o ON o.id = oi.order_id
            WHERE o.status IN ('placed', 'processing') AND oi.product_id = pi.product_id AND oi.size = pi.size), 0))
          ORDER BY array_position(ARRAY['XS', 'S', 'M', 'L', 'XL', 'XXL'], pi.size))
        FROM product_inventory pi WHERE pi.product_id = p_product_id), '[]'::jsonb),
      'series', COALESCE((SELECT jsonb_agg(jsonb_build_object('bucket', to_char(d.b, 'YYYY-MM-DD'),
          'units', COALESCE(s.units, 0), 'revenue', COALESCE(s.revenue, 0)) ORDER BY d.b)
        FROM generate_series(date_trunc('day', p_from AT TIME ZONE v_tz),
          date_trunc('day', (p_to - interval '1 microsecond') AT TIME ZONE v_tz), interval '1 day') AS d(b)
        LEFT JOIN (SELECT date_trunc('day', placed_at AT TIME ZONE v_tz) AS b, sum(quantity) AS units, sum(subtotal) AS revenue
          FROM inrange GROUP BY 1) s ON s.b = d.b), '[]'::jsonb),
      'by_size', COALESCE((SELECT jsonb_agg(jsonb_build_object('key', size, 'units', units, 'revenue', revenue)
          ORDER BY array_position(ARRAY['XS', 'S', 'M', 'L', 'XL', 'XXL'], size))
        FROM (SELECT size, sum(quantity) AS units, sum(subtotal) AS revenue FROM inrange GROUP BY size) z), '[]'::jsonb),
      'by_color', COALESCE((SELECT jsonb_agg(jsonb_build_object('key', color, 'units', units, 'revenue', revenue) ORDER BY units DESC)
        FROM (SELECT COALESCE(NULLIF(color, ''), 'Unspecified') AS color, sum(quantity) AS units, sum(subtotal) AS revenue
              FROM inrange GROUP BY 1) z), '[]'::jsonb),
      'category_average', (SELECT jsonb_build_object('products', products,
          'units', CASE WHEN products > 0 THEN round(units::numeric / products, 2) ELSE 0 END,
          'revenue', CASE WHEN products > 0 THEN round(revenue::numeric / products, 2) ELSE 0 END) FROM cat)
    )
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Customers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_customer_list(p_search text DEFAULT NULL, p_segment uuid DEFAULT NULL,
  p_sort text DEFAULT 'last_order_desc', p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_q text := NULLIF(lower(trim(p_search)), '');
  v_rules jsonb;
  v_total integer;
  v_rows jsonb;
BEGIN
  PERFORM admin_require('customers.view');
  IF p_segment IS NOT NULL THEN
    SELECT rules INTO v_rules FROM customer_segments WHERE id = p_segment;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Segment not found' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  WITH base AS (
    SELECT * FROM admin_customer_base() b
    WHERE (v_q IS NULL OR b.email_key LIKE '%' || v_q || '%' OR lower(COALESCE(b.name, '')) LIKE '%' || v_q || '%'
           OR regexp_replace(COALESCE(b.phone, ''), '\D', '', 'g') LIKE '%' || NULLIF(regexp_replace(v_q, '\D', '', 'g'), '') || '%')
      AND (v_rules IS NULL OR customer_matches_rules(v_rules, b.orders, b.total_spent, b.first_order_at,
           b.last_order_at, b.cancelled_orders, b.registered_at IS NOT NULL, b.governorate))
  )
  SELECT (SELECT count(*) FROM base),
    COALESCE((SELECT jsonb_agg(to_jsonb(r)) FROM (
      SELECT b.*, CASE WHEN b.kept_orders > 0 THEN round(b.total_spent::numeric / b.kept_orders) ELSE 0 END AS aov,
        CASE WHEN b.orders = 0 THEN 'no_orders'
             WHEN b.first_order_at >= now() - interval '30 days' THEN 'new'
             WHEN b.last_order_at >= now() - interval '90 days' THEN 'active'
             ELSE 'inactive' END AS lifecycle
      FROM base b ORDER BY
        CASE WHEN p_sort = 'spent_desc' THEN b.total_spent END DESC NULLS LAST,
        CASE WHEN p_sort = 'orders_desc' THEN b.orders END DESC NULLS LAST,
        CASE WHEN p_sort = 'registered_desc' THEN b.registered_at END DESC NULLS LAST,
        CASE WHEN p_sort = 'name_asc' THEN lower(b.name) END ASC NULLS LAST,
        b.last_order_at DESC NULLS LAST, b.registered_at DESC NULLS LAST, b.email_key
      LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 200) OFFSET GREATEST(COALESCE(p_offset, 0), 0)) r), '[]'::jsonb)
  INTO v_total, v_rows;
  RETURN jsonb_build_object('total', v_total, 'rows', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_segment_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_require_any(ARRAY['customers.view', 'analytics.view']);
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'description', s.description,
      'rules', s.rules, 'is_system', s.is_system, 'customers', x.customers, 'total_spent', x.spent)
      ORDER BY s.sort_order, s.name)
    FROM customer_segments s
    CROSS JOIN LATERAL (
      SELECT count(*) AS customers, COALESCE(sum(b.total_spent), 0) AS spent FROM admin_customer_base() b
      WHERE customer_matches_rules(s.rules, b.orders, b.total_spent, b.first_order_at, b.last_order_at,
        b.cancelled_orders, b.registered_at IS NOT NULL, b.governorate)
    ) x), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_customer_profile(p_key text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c record;
  v_key text := lower(trim(p_key));
BEGIN
  PERFORM admin_require('customers.view');
  IF v_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT * INTO v_c FROM admin_customer_base() b WHERE b.customer_id = v_key::uuid LIMIT 1;
  ELSE
    SELECT * INTO v_c FROM admin_customer_base() b WHERE b.email_key = v_key LIMIT 1;
  END IF;
  IF v_c.email_key IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'customer', to_jsonb(v_c) || jsonb_build_object(
      'aov', CASE WHEN v_c.kept_orders > 0 THEN round(v_c.total_spent::numeric / v_c.kept_orders) ELSE 0 END,
      'purchase_interval_days', CASE WHEN v_c.orders > 1
        THEN round(extract(epoch FROM (v_c.last_order_at - v_c.first_order_at)) / 86400.0 / (v_c.orders - 1), 1) END,
      'profile', (SELECT jsonb_build_object('gender', c.gender, 'date_of_birth', c.date_of_birth, 'city', c.city)
        FROM customers c WHERE c.id = v_c.customer_id)),
    'addresses', COALESCE((SELECT jsonb_agg(jsonb_build_object('label', a.label, 'address', a.address, 'city', a.city,
        'governorate', a.governorate, 'postal_code', a.postal_code, 'is_default', a.is_default) ORDER BY a.is_default DESC)
      FROM customer_addresses a WHERE a.customer_id = v_c.customer_id), '[]'::jsonb),
    'orders', COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.placed_at DESC) FROM (
        SELECT o.id, o.order_number, o.placed_at, o.status, o.payment_status, o.total, o.discount_code,
          (SELECT COALESCE(sum(quantity), 0) FROM order_items WHERE order_id = o.id) AS items
        FROM orders o WHERE lower(trim(o.email)) = v_c.email_key
           OR (v_c.customer_id IS NOT NULL AND o.customer_id = v_c.customer_id)
        ORDER BY o.placed_at DESC LIMIT 100) o), '[]'::jsonb),
    'favorite_categories', COALESCE((SELECT jsonb_agg(jsonb_build_object('category', category, 'units', units) ORDER BY units DESC)
      FROM (SELECT COALESCE(p.category, 'Unknown') AS category, sum(oi.quantity) AS units
            FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN products p ON p.id = oi.product_id
            WHERE lower(trim(o.email)) = v_c.email_key AND o.status NOT IN ('cancelled', 'refunded')
            GROUP BY 1 ORDER BY 2 DESC LIMIT 5) f), '[]'::jsonb),
    'recent_products', COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.last_bought DESC) FROM (
        SELECT oi.product_id, max(oi.product_name) AS name, max(oi.image) AS image, sum(oi.quantity) AS units,
          max(o.placed_at) AS last_bought
        FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE lower(trim(o.email)) = v_c.email_key AND o.status <> 'cancelled'
        GROUP BY oi.product_id ORDER BY max(o.placed_at) DESC LIMIT 8) r), '[]'::jsonb),
    'refunds', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'order_number', o.order_number, 'order_id', o.id,
        'amount', r.amount, 'status', r.status, 'reason', r.reason, 'created_at', r.created_at) ORDER BY r.created_at DESC)
      FROM refunds r JOIN orders o ON o.id = r.order_id WHERE lower(trim(o.email)) = v_c.email_key), '[]'::jsonb),
    'returns', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', rr.id, 'order_number', o.order_number, 'type', rr.type,
        'status', rr.status, 'reason', rr.reason, 'requested_at', rr.requested_at) ORDER BY rr.requested_at DESC)
      FROM order_return_requests rr JOIN orders o ON o.id = rr.order_id WHERE lower(trim(o.email)) = v_c.email_key), '[]'::jsonb),
    'support', CASE WHEN admin_has_permission('support.view') OR admin_has_permission('customers.view') THEN jsonb_build_object(
      'tickets', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'ticket_number', t.ticket_number,
          'subject', t.subject, 'status', t.status, 'priority', t.priority, 'created_at', t.created_at) ORDER BY t.created_at DESC)
        FROM support_tickets t WHERE lower(t.email) = v_c.email_key
          OR (v_c.customer_id IS NOT NULL AND t.user_id = v_c.customer_id)), '[]'::jsonb),
      'messages', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'subject', m.subject, 'status', m.status,
          'created_at', m.created_at) ORDER BY m.created_at DESC)
        FROM contact_messages m WHERE lower(m.email) = v_c.email_key), '[]'::jsonb)) END,
    'notes', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'author_email', n.author_email,
        'created_at', n.created_at) ORDER BY n.created_at DESC)
      FROM admin_notes n WHERE n.entity_type = 'customer' AND n.entity_id = v_c.email_key), '[]'::jsonb),
    'segments', COALESCE((SELECT jsonb_agg(s.name ORDER BY s.sort_order) FROM customer_segments s
      WHERE customer_matches_rules(s.rules, v_c.orders, v_c.total_spent, v_c.first_order_at, v_c.last_order_at,
        v_c.cancelled_orders, v_c.registered_at IS NOT NULL, v_c.governorate)), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_customer_analytics(p_from timestamptz, p_to timestamptz,
  p_grain text DEFAULT 'month', p_tz text DEFAULT 'Africa/Cairo')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tz text := admin_safe_tz(p_tz);
  v_len interval := p_to - p_from;
BEGIN
  PERFORM admin_require('analytics.view');
  PERFORM admin_check_range(p_from, p_to);
  IF p_grain NOT IN ('day', 'week', 'month', 'year') THEN
    RAISE EXCEPTION 'Invalid grain %', p_grain USING ERRCODE = 'P0001';
  END IF;

  RETURN (
    WITH valid AS (
      SELECT lower(trim(email)) AS e, placed_at, total, status FROM orders WHERE status <> 'cancelled'
    ), firsts AS (
      SELECT e, min(placed_at) AS first_at FROM valid GROUP BY e
    ), cur AS (
      SELECT DISTINCT e FROM valid WHERE placed_at >= p_from AND placed_at < p_to
    ), prev AS (
      SELECT DISTINCT e FROM valid WHERE placed_at >= p_from - v_len AND placed_at < p_from
    ), per AS (
      SELECT e, count(*) AS orders, COALESCE(sum(total) FILTER (WHERE status <> 'refunded'), 0) AS spent
      FROM valid GROUP BY e
    )
    SELECT jsonb_build_object(
      'buyers', (SELECT count(*) FROM cur),
      'new_buyers', (SELECT count(*) FROM cur JOIN firsts f USING (e) WHERE f.first_at >= p_from),
      'returning_buyers', (SELECT count(*) FROM cur JOIN firsts f USING (e) WHERE f.first_at < p_from),
      'previous_buyers', (SELECT count(*) FROM prev),
      'retained_buyers', (SELECT count(*) FROM prev JOIN cur USING (e)),
      'customers_with_orders', (SELECT count(*) FROM per),
      'repeat_customers', (SELECT count(*) FROM per WHERE orders >= 2),
      'lifetime_revenue', (SELECT COALESCE(sum(spent), 0) FROM per),
      'lifetime_orders', (SELECT COALESCE(sum(orders), 0) FROM per),
      'registered_accounts', (SELECT count(*) FROM customers),
      'new_accounts', (SELECT count(*) FROM customers WHERE created_at >= p_from AND created_at < p_to),
      'series', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('bucket', to_char(bk.b, 'YYYY-MM-DD'),
          'new', COALESCE(x.new_buyers, 0), 'returning', COALESCE(x.returning_buyers, 0)) ORDER BY bk.b)
        FROM generate_series(date_trunc(p_grain, p_from AT TIME ZONE v_tz),
          date_trunc(p_grain, (p_to - interval '1 microsecond') AT TIME ZONE v_tz), ('1 ' || p_grain)::interval) AS bk(b)
        LEFT JOIN (
          SELECT date_trunc(p_grain, v.placed_at AT TIME ZONE v_tz) AS b,
            count(DISTINCT v.e) FILTER (WHERE date_trunc(p_grain, f.first_at AT TIME ZONE v_tz) = date_trunc(p_grain, v.placed_at AT TIME ZONE v_tz)) AS new_buyers,
            count(DISTINCT v.e) FILTER (WHERE date_trunc(p_grain, f.first_at AT TIME ZONE v_tz) < date_trunc(p_grain, v.placed_at AT TIME ZONE v_tz)) AS returning_buyers
          FROM valid v JOIN firsts f USING (e)
          WHERE v.placed_at >= p_from AND v.placed_at < p_to GROUP BY 1
        ) x ON x.b = bk.b), '[]'::jsonb),
      'ltv_distribution', (SELECT jsonb_agg(jsonb_build_object('band', band, 'customers', n) ORDER BY ord) FROM (
        SELECT band, ord, count(p.e) AS n FROM (VALUES ('Under EGP 500', 1, 0, 500), ('EGP 500–1,000', 2, 500, 1000),
          ('EGP 1,000–2,500', 3, 1000, 2500), ('EGP 2,500–5,000', 4, 2500, 5000), ('EGP 5,000+', 5, 5000, NULL))
          AS bands(band, ord, lo, hi)
        LEFT JOIN per p ON p.spent >= bands.lo AND (bands.hi IS NULL OR p.spent < bands.hi)
        GROUP BY band, ord) z),
      'top_customers', CASE WHEN admin_has_permission('customers.view') THEN COALESCE((
        SELECT jsonb_agg(jsonb_build_object('email_key', b.email_key, 'name', b.name, 'orders', b.orders,
          'total_spent', b.total_spent, 'last_order_at', b.last_order_at) ORDER BY b.total_spent DESC)
        FROM (SELECT * FROM admin_customer_base() WHERE total_spent > 0 ORDER BY total_spent DESC LIMIT 10) b), '[]'::jsonb) END,
      'acquisition', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('source', src, 'orders', orders, 'revenue', revenue) ORDER BY orders DESC)
        FROM (
          SELECT COALESCE(fe.utm_source, fe.referrer_host, 'direct') AS src, count(*) AS orders, COALESCE(sum(pe.value), 0) AS revenue
          FROM storefront_events pe
          LEFT JOIN LATERAL (SELECT e2.utm_source, e2.referrer_host FROM storefront_events e2
            WHERE e2.session_id = pe.session_id ORDER BY e2.created_at LIMIT 1) fe ON true
          WHERE pe.event_type = 'purchase' AND pe.created_at >= p_from AND pe.created_at < p_to
          GROUP BY 1 ORDER BY 2 DESC LIMIT 12) a), '[]'::jsonb)
    )
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Conversion and geography
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_conversion_funnel(p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_require('analytics.view');
  PERFORM admin_check_range(p_from, p_to);
  RETURN (
    WITH ev AS (
      SELECT * FROM storefront_events WHERE created_at >= p_from AND created_at < p_to
    ), s AS (
      SELECT session_id, max(device) AS device,
        bool_or(event_type = 'product_view') AS viewed,
        bool_or(event_type = 'add_to_cart') AS carted,
        bool_or(event_type = 'begin_checkout') AS checkout,
        bool_or(event_type = 'purchase') AS purchased
      FROM ev GROUP BY session_id
    ), src AS (
      SELECT DISTINCT ON (session_id) session_id, COALESCE(utm_source, referrer_host, 'direct') AS source
      FROM ev ORDER BY session_id, created_at
    )
    SELECT jsonb_build_object(
      'tracking_since', (SELECT min(created_at) FROM storefront_events),
      'sessions', (SELECT count(*) FROM s),
      'product_view_sessions', (SELECT count(*) FROM s WHERE viewed),
      'add_to_cart_sessions', (SELECT count(*) FROM s WHERE carted),
      'checkout_sessions', (SELECT count(*) FROM s WHERE checkout),
      'purchase_sessions', (SELECT count(*) FROM s WHERE purchased),
      'product_views', (SELECT count(*) FROM ev WHERE event_type = 'product_view'),
      'add_to_carts', (SELECT count(*) FROM ev WHERE event_type = 'add_to_cart'),
      'by_device', COALESCE((SELECT jsonb_agg(jsonb_build_object('device', COALESCE(device, 'unknown'),
          'sessions', n, 'purchase_sessions', p) ORDER BY n DESC)
        FROM (SELECT device, count(*) AS n, count(*) FILTER (WHERE purchased) AS p FROM s GROUP BY device) d), '[]'::jsonb),
      'by_source', COALESCE((SELECT jsonb_agg(jsonb_build_object('source', source, 'sessions', n,
          'purchase_sessions', p) ORDER BY n DESC)
        FROM (SELECT src.source, count(*) AS n, count(*) FILTER (WHERE s.purchased) AS p
              FROM src JOIN s USING (session_id) GROUP BY src.source ORDER BY 2 DESC LIMIT 12) d), '[]'::jsonb),
      'abandoned_carts', (SELECT jsonb_build_object('carts', count(*), 'value', COALESCE(sum(cart_value), 0),
          'emails_sent', count(*) FILTER (WHERE email_sent_at IS NOT NULL),
          'recovered', count(*) FILTER (WHERE recovered_at IS NOT NULL),
          'recovered_value', COALESCE(sum(cart_value) FILTER (WHERE recovered_at IS NOT NULL), 0))
        FROM cart_abandonment_tracking WHERE created_at >= p_from AND created_at < p_to)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_geo_breakdown(p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_require('analytics.view');
  PERFORM admin_check_range(p_from, p_to);
  RETURN (
    WITH o AS (
      SELECT *, COALESCE(NULLIF(trim(governorate), ''), 'Unknown') AS gov,
        COALESCE(NULLIF(initcap(trim(city)), ''), 'Unknown') AS cty
      FROM orders WHERE placed_at >= p_from AND placed_at < p_to
    )
    SELECT jsonb_build_object(
      'governorates', COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.revenue DESC) FROM (
          SELECT gov AS governorate, count(*) FILTER (WHERE status <> 'cancelled') AS orders,
            count(*) AS orders_placed, count(*) FILTER (WHERE status = 'cancelled') AS cancelled,
            COALESCE(sum(total) FILTER (WHERE status <> 'cancelled'), 0) AS revenue,
            count(DISTINCT lower(trim(email))) FILTER (WHERE status <> 'cancelled') AS customers,
            round(avg(extract(epoch FROM (delivered_at - placed_at)) / 86400.0) FILTER (WHERE delivered_at IS NOT NULL), 1) AS avg_delivery_days
          FROM o GROUP BY gov) g), '[]'::jsonb),
      'cities', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.orders DESC) FROM (
          SELECT cty AS city, max(gov) AS governorate, count(*) FILTER (WHERE status <> 'cancelled') AS orders,
            COALESCE(sum(total) FILTER (WHERE status <> 'cancelled'), 0) AS revenue,
            count(DISTINCT lower(trim(email))) FILTER (WHERE status <> 'cancelled') AS customers
          FROM o GROUP BY cty ORDER BY 3 DESC LIMIT 25) c), '[]'::jsonb)
    )
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Finance
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_finance_report(p_from timestamptz, p_to timestamptz,
  p_grain text DEFAULT 'month', p_tz text DEFAULT 'Africa/Cairo')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tz text := admin_safe_tz(p_tz);
  v_from_date date := (p_from AT TIME ZONE v_tz)::date;
  v_to_date date := ((p_to - interval '1 microsecond') AT TIME ZONE v_tz)::date;
BEGIN
  PERFORM admin_require('finance.view');
  PERFORM admin_check_range(p_from, p_to);
  IF p_grain NOT IN ('day', 'week', 'month', 'year') THEN
    RAISE EXCEPTION 'Invalid grain %', p_grain USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object(
    'summary', admin_period_metrics(p_from, p_to, true),
    'expenses_total', (SELECT COALESCE(sum(amount), 0) FROM operating_expenses
      WHERE incurred_on BETWEEN v_from_date AND v_to_date),
    'expenses_by_category', COALESCE((SELECT jsonb_agg(jsonb_build_object('category', category, 'amount', amount,
        'entries', n) ORDER BY amount DESC)
      FROM (SELECT category, sum(amount) AS amount, count(*) AS n FROM operating_expenses
            WHERE incurred_on BETWEEN v_from_date AND v_to_date GROUP BY category) e), '[]'::jsonb),
    'series', COALESCE((
      WITH buckets AS (
        SELECT generate_series(date_trunc(p_grain, p_from AT TIME ZONE v_tz),
          date_trunc(p_grain, (p_to - interval '1 microsecond') AT TIME ZONE v_tz), ('1 ' || p_grain)::interval) AS b
      ), v AS (
        SELECT o.*, date_trunc(p_grain, o.placed_at AT TIME ZONE v_tz) AS b FROM orders o
        WHERE o.placed_at >= p_from AND o.placed_at < p_to AND o.status <> 'cancelled'
      ), ord AS (
        SELECT b, sum(subtotal) AS gross_sales, sum(discount_amount) AS discounts, sum(shipping_cost) AS shipping,
          sum(total) AS total_revenue, count(*) AS orders FROM v GROUP BY b
      ), cg AS (
        SELECT v.b, sum(c.unit_cost::bigint * oi.quantity) AS cogs,
          sum(oi.quantity) FILTER (WHERE c.order_item_id IS NOT NULL) AS costed_units, sum(oi.quantity) AS units
        FROM order_items oi JOIN v ON v.id = oi.order_id
        LEFT JOIN order_item_costs c ON c.order_item_id = oi.id
        WHERE v.status <> 'refunded' GROUP BY v.b
      ), refs AS (
        SELECT date_trunc(p_grain, verified_at AT TIME ZONE v_tz) AS b, sum(amount) AS refunds FROM refunds
        WHERE status = 'completed' AND verified_at >= p_from AND verified_at < p_to GROUP BY 1
      ), ex AS (
        SELECT date_trunc(p_grain, incurred_on::timestamp) AS b, sum(amount) AS expenses,
          sum(amount) FILTER (WHERE category = 'payment_fees') AS payment_fees
        FROM operating_expenses WHERE incurred_on BETWEEN v_from_date AND v_to_date GROUP BY 1
      )
      SELECT jsonb_agg(jsonb_build_object('bucket', to_char(bk.b, 'YYYY-MM-DD'),
        'orders', COALESCE(ord.orders, 0),
        'gross_sales', COALESCE(ord.gross_sales, 0), 'discounts', COALESCE(ord.discounts, 0),
        'refunds', COALESCE(refs.refunds, 0), 'shipping', COALESCE(ord.shipping, 0),
        'total_revenue', COALESCE(ord.total_revenue, 0),
        'cogs', COALESCE(cg.cogs, 0), 'costed_units', COALESCE(cg.costed_units, 0), 'kept_units', COALESCE(cg.units, 0),
        'expenses', COALESCE(ex.expenses, 0), 'payment_fees', COALESCE(ex.payment_fees, 0)) ORDER BY bk.b)
      FROM buckets bk LEFT JOIN ord ON ord.b = bk.b LEFT JOIN cg ON cg.b = bk.b
      LEFT JOIN refs ON refs.b = bk.b LEFT JOIN ex ON ex.b = bk.b), '[]'::jsonb),
    'products_without_cost', (SELECT count(*) FROM products p WHERE p.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM product_costs pc WHERE pc.product_id = p.id))
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_refund_report(p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_require_any(ARRAY['orders.view', 'finance.view']);
  PERFORM admin_check_range(p_from, p_to);
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'order_id', r.order_id, 'order_number', o.order_number, 'amount', r.amount,
      'status', r.status, 'method', r.method, 'reason', r.reason, 'reference', r.provider_refund_id,
      'created_at', r.created_at, 'verified_at', r.verified_at, 'created_by', cu.email, 'verified_by', vu.email,
      'failure_reason', r.failure_reason) ORDER BY r.created_at DESC)
    FROM refunds r JOIN orders o ON o.id = r.order_id
    LEFT JOIN auth.users cu ON cu.id = r.created_by
    LEFT JOIN auth.users vu ON vu.id = r.verified_by
    WHERE (r.created_at >= p_from AND r.created_at < p_to) OR (r.verified_at >= p_from AND r.verified_at < p_to)), '[]'::jsonb);
END;
$$;

-- ---------------------------------------------------------------------------
-- Marketing
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_discount_performance(p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_require('marketing.view');
  PERFORM admin_check_range(p_from, p_to);
  RETURN jsonb_build_object(
    'codes', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', d.id, 'code', d.code, 'description', d.description, 'discount_type', d.discount_type,
        'discount_value', d.discount_value, 'minimum_purchase', d.minimum_purchase, 'usage_limit', d.usage_limit,
        'usage_count', d.usage_count, 'valid_from', d.valid_from, 'valid_until', d.valid_until,
        'is_active', d.is_active, 'applies_to', d.applies_to, 'product_ids', to_jsonb(d.product_ids),
        'categories', to_jsonb(d.categories), 'campaign', d.campaign, 'created_at', d.created_at,
        'orders', COALESCE(s.orders, 0), 'revenue', COALESCE(s.revenue, 0), 'gross_sales', COALESCE(s.gross_sales, 0),
        'discount_given', COALESCE(s.discount_given, 0), 'customers', COALESCE(s.customers, 0),
        'new_customers', COALESCE(s.new_customers, 0)) ORDER BY COALESCE(s.revenue, 0) DESC, d.created_at DESC)
      FROM discount_codes d
      LEFT JOIN (
        SELECT o.discount_code, count(*) AS orders, sum(o.total) AS revenue, sum(o.subtotal) AS gross_sales,
          sum(o.discount_amount) AS discount_given, count(DISTINCT lower(trim(o.email))) AS customers,
          count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM orders o2 WHERE lower(trim(o2.email)) = lower(trim(o.email))
            AND o2.status <> 'cancelled' AND o2.placed_at < o.placed_at)) AS new_customers
        FROM orders o
        WHERE o.discount_code IS NOT NULL AND o.status <> 'cancelled' AND o.placed_at >= p_from AND o.placed_at < p_to
        GROUP BY o.discount_code
      ) s ON s.discount_code = d.code), '[]'::jsonb),
    'totals', (SELECT jsonb_build_object('orders', count(*),
        'discounted_orders', count(*) FILTER (WHERE discount_amount > 0),
        'attributed_orders', count(*) FILTER (WHERE discount_code IS NOT NULL),
        'discount_given', COALESCE(sum(discount_amount), 0), 'revenue', COALESCE(sum(total), 0))
      FROM orders WHERE status <> 'cancelled' AND placed_at >= p_from AND placed_at < p_to),
    'recovery', (SELECT jsonb_build_object('carts', count(*), 'value', COALESCE(sum(cart_value), 0),
        'emails_sent', count(*) FILTER (WHERE email_sent_at IS NOT NULL),
        'recovered', count(*) FILTER (WHERE recovered_at IS NOT NULL),
        'recovered_value', COALESCE(sum(cart_value) FILTER (WHERE recovered_at IS NOT NULL), 0))
      FROM cart_abandonment_tracking WHERE created_at >= p_from AND created_at < p_to),
    'newsletter', (SELECT jsonb_build_object('active', count(*) FILTER (WHERE is_active),
        'new', count(*) FILTER (WHERE COALESCE(subscribed_at, created_at) >= p_from AND COALESCE(subscribed_at, created_at) < p_to),
        'unsubscribed', count(*) FILTER (WHERE unsubscribed_at >= p_from AND unsubscribed_at < p_to))
      FROM newsletter_subscribers)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Activity feed, search, system health, export log
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_activity_feed(p_limit integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_n integer := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  v_orders boolean := admin_has_permission('orders.view');
  v_customers boolean := admin_has_permission('customers.view');
  v_inventory boolean := admin_has_permission('inventory.view');
  v_products boolean := admin_has_permission('products.view');
  v_audit boolean := admin_has_permission('audit.view');
BEGIN
  PERFORM admin_require('dashboard.view');
  RETURN COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.at DESC) FROM (
    SELECT * FROM (
      (SELECT 'order_placed' AS type, o.placed_at AS at, 'New order ' || o.order_number AS title,
        fmt_egp(o.total) || ' · ' || COALESCE(o.governorate, o.city, '') AS detail,
        '/admin/orders/' || o.id AS link, NULL::text AS actor
       FROM orders o WHERE v_orders ORDER BY o.placed_at DESC LIMIT v_n)
      UNION ALL
      (SELECT 'customer_registered', c.created_at, 'New customer account',
        COALESCE(NULLIF(c.first_name, ''), 'Customer') || ' signed up', '/admin/customers/' || lower(c.email), NULL
       FROM customers c WHERE v_customers ORDER BY c.created_at DESC LIMIT v_n)
      UNION ALL
      (SELECT CASE pa.status WHEN 'failed' THEN 'payment_failed' ELSE 'payment_received' END, pa.created_at,
        CASE pa.status WHEN 'failed' THEN 'Payment not collected · ' ELSE 'Payment received · ' END || o.order_number,
        fmt_egp(pa.amount) || ' · ' || upper(pa.provider), '/admin/orders/' || o.id, NULL
       FROM payment_attempts pa JOIN orders o ON o.id = pa.order_id
       WHERE v_orders AND pa.status IN ('captured', 'failed') ORDER BY pa.created_at DESC LIMIT v_n)
      UNION ALL
      (SELECT 'order_' || h.to_status, h.created_at, 'Order ' || o.order_number || ' ' || h.to_status,
        COALESCE(h.reason, 'from ' || COALESCE(h.from_status, '—')), '/admin/orders/' || o.id, u.email
       FROM order_status_history h JOIN orders o ON o.id = h.order_id LEFT JOIN auth.users u ON u.id = h.changed_by
       WHERE v_orders AND h.to_status IN ('processing', 'shipped', 'delivered', 'cancelled', 'refunded')
       ORDER BY h.created_at DESC LIMIT v_n)
      UNION ALL
      (SELECT 'refund_' || r.status, COALESCE(r.verified_at, r.created_at),
        CASE r.status WHEN 'completed' THEN 'Refund verified · ' WHEN 'failed' THEN 'Refund failed · ' ELSE 'Refund created · ' END || o.order_number,
        fmt_egp(r.amount), '/admin/orders/' || o.id, NULL
       FROM refunds r JOIN orders o ON o.id = r.order_id WHERE v_orders
       ORDER BY COALESCE(r.verified_at, r.created_at) DESC LIMIT v_n)
      UNION ALL
      (SELECT 'inventory_' || m.reason, m.created_at,
        'Stock ' || CASE WHEN m.delta > 0 THEN '+' ELSE '' END || m.delta || ' · ' || COALESCE(m.product_name, m.product_id) || ' (' || m.size || ')',
        replace(m.reason, '_', ' ') || ' · ' || m.previous_quantity || ' → ' || m.new_quantity,
        '/admin/inventory?product=' || m.product_id, m.actor_email
       FROM inventory_movements m
       WHERE v_inventory AND m.reason NOT IN ('order_placed', 'order_cancelled', 'order_refunded')
       ORDER BY m.created_at DESC LIMIT v_n)
      UNION ALL
      (SELECT 'product_created', p.created_at, 'Product added · ' || p.name, initcap(p.status),
        '/admin/products/' || p.id, NULL
       FROM products p WHERE v_products ORDER BY p.created_at DESC LIMIT v_n)
      UNION ALL
      (SELECT 'admin_action', l.created_at, l.action || ' · ' || COALESCE(l.resource_type, ''),
        COALESCE(l.resource_id, ''), '/admin/audit?id=' || l.id, l.user_email
       FROM admin_activity_log l
       WHERE v_audit AND l.action NOT IN ('inventory.adjusted', 'order.status_changed')
       ORDER BY l.created_at DESC LIMIT v_n)
    ) u ORDER BY at DESC LIMIT v_n
  ) x), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_global_search(p_query text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_q text := trim(COALESCE(p_query, ''));
  v_like text;
  v_digits text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM admin_users WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_q) < 2 THEN
    RETURN jsonb_build_object('orders', '[]'::jsonb, 'products', '[]'::jsonb, 'customers', '[]'::jsonb,
      'discounts', '[]'::jsonb, 'categories', '[]'::jsonb);
  END IF;
  v_q := left(v_q, 80);
  v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_digits := NULLIF(regexp_replace(v_q, '\D', '', 'g'), '');

  RETURN jsonb_build_object(
    'orders', CASE WHEN admin_has_permission('orders.view') THEN COALESCE((SELECT jsonb_agg(to_jsonb(o)) FROM (
        SELECT id, order_number, status, payment_status, total, placed_at,
          trim(first_name || ' ' || last_name) AS customer
        FROM orders
        WHERE order_number ILIKE v_like OR email ILIKE v_like OR (first_name || ' ' || last_name) ILIKE v_like
          OR (v_digits IS NOT NULL AND char_length(v_digits) >= 5 AND regexp_replace(phone, '\D', '', 'g') LIKE '%' || v_digits || '%')
        ORDER BY placed_at DESC LIMIT 6) o), '[]'::jsonb) ELSE '[]'::jsonb END,
    'products', CASE WHEN admin_has_permission('products.view') THEN COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM (
        SELECT id, name, sku, category, status, price,
          COALESCE(gallery[1], (SELECT image FROM product_colors c WHERE c.product_id = products.id ORDER BY sort_order LIMIT 1)) AS image
        FROM products
        WHERE name ILIKE v_like OR sku ILIKE v_like OR id ILIKE v_like OR slug ILIKE v_like OR category ILIKE v_like
        ORDER BY (status = 'active') DESC, name LIMIT 6) p), '[]'::jsonb) ELSE '[]'::jsonb END,
    'customers', CASE WHEN admin_has_permission('customers.view') THEN COALESCE((SELECT jsonb_agg(to_jsonb(c)) FROM (
        SELECT email_key, name, email, orders, total_spent FROM admin_customer_base()
        WHERE email_key LIKE lower(v_like) OR name ILIKE v_like
          OR (v_digits IS NOT NULL AND char_length(v_digits) >= 5 AND regexp_replace(COALESCE(phone, ''), '\D', '', 'g') LIKE '%' || v_digits || '%')
        ORDER BY last_order_at DESC NULLS LAST LIMIT 6) c), '[]'::jsonb) ELSE '[]'::jsonb END,
    'discounts', CASE WHEN admin_has_permission('marketing.view') THEN COALESCE((SELECT jsonb_agg(to_jsonb(d)) FROM (
        SELECT id, code, discount_type, discount_value, is_active, campaign FROM discount_codes
        WHERE code ILIKE v_like OR description ILIKE v_like OR campaign ILIKE v_like
        ORDER BY is_active DESC, created_at DESC LIMIT 6) d), '[]'::jsonb) ELSE '[]'::jsonb END,
    'categories', CASE WHEN admin_has_permission('products.view') THEN COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'category', c, 'products', (SELECT count(*) FROM products WHERE category = c AND status <> 'archived')))
      FROM unnest(ARRAY['T-Shirts', 'Hoodies', 'Pants', 'Denim', 'Tops', 'Jackets', 'Caps', 'Accessories']) c
      WHERE c ILIKE v_like), '[]'::jsonb) ELSE '[]'::jsonb END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_system_health()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jobs jsonb;
BEGIN
  PERFORM admin_require('system.view');
  IF to_regclass('cron.job') IS NOT NULL THEN
    IF to_regclass('cron.job_run_details') IS NOT NULL THEN
      EXECUTE $q$
        SELECT COALESCE(jsonb_agg(jsonb_build_object('name', j.jobname, 'schedule', j.schedule, 'active', j.active,
          'last_status', d.status, 'last_run', d.start_time, 'last_message', left(d.return_message, 200),
          'failures_7d', (SELECT count(*) FROM cron.job_run_details f WHERE f.jobid = j.jobid AND f.status = 'failed'
            AND f.start_time >= now() - interval '7 days')) ORDER BY j.jobname), '[]'::jsonb)
        FROM cron.job j
        LEFT JOIN LATERAL (SELECT status, start_time, return_message FROM cron.job_run_details r
          WHERE r.jobid = j.jobid ORDER BY start_time DESC LIMIT 1) d ON true$q$ INTO v_jobs;
    ELSE
      EXECUTE $q$SELECT COALESCE(jsonb_agg(jsonb_build_object('name', jobname, 'schedule', schedule,
        'active', active) ORDER BY jobname), '[]'::jsonb) FROM cron.job$q$ INTO v_jobs;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'checked_at', now(),
    'email', (SELECT jsonb_build_object(
        'sent_7d', count(*) FILTER (WHERE COALESCE(status, 'sent') = 'sent'),
        'failed_7d', count(*) FILTER (WHERE status = 'failed'),
        'by_type', COALESCE((SELECT jsonb_agg(jsonb_build_object('type', email_type, 'sent', s, 'failed', f) ORDER BY s + f DESC)
          FROM (SELECT email_type, count(*) FILTER (WHERE COALESCE(status, 'sent') = 'sent') AS s,
                  count(*) FILTER (WHERE status = 'failed') AS f
                FROM email_logs WHERE created_at >= now() - interval '7 days' GROUP BY email_type) t), '[]'::jsonb),
        'last_failure', (SELECT jsonb_build_object('at', created_at, 'type', email_type, 'error', left(error_message, 300))
          FROM email_logs WHERE status = 'failed' ORDER BY created_at DESC LIMIT 1))
      FROM email_logs WHERE created_at >= now() - interval '7 days'),
    'jobs', v_jobs,
    'payments', (SELECT jsonb_build_object(
        'captured_30d', count(*) FILTER (WHERE status IN ('captured', 'partially_refunded', 'refunded')),
        'failed_30d', count(*) FILTER (WHERE status = 'failed'),
        'pending_30d', count(*) FILTER (WHERE status = 'pending'))
      FROM payment_attempts WHERE created_at >= now() - interval '30 days'),
    'orders', jsonb_build_object(
      'stale_placed', (SELECT count(*) FROM orders WHERE status = 'placed' AND placed_at < now() - interval '48 hours'),
      'stale_shipped', (SELECT count(*) FROM orders WHERE status = 'shipped' AND shipped_at < now() - interval '7 days'),
      'delivered_unpaid', (SELECT count(*) FROM orders WHERE status = 'delivered' AND COALESCE(payment_status, 'pending') = 'pending'),
      'last_order_at', (SELECT max(placed_at) FROM orders)),
    'tracking', jsonb_build_object(
      'events_24h', (SELECT count(*) FROM storefront_events WHERE created_at >= now() - interval '24 hours'),
      'last_event_at', (SELECT max(created_at) FROM storefront_events),
      'tracking_since', (SELECT min(created_at) FROM storefront_events)),
    'inventory', jsonb_build_object(
      'movements_24h', (SELECT count(*) FROM inventory_movements WHERE created_at >= now() - interval '24 hours'),
      'last_movement_at', (SELECT max(created_at) FROM inventory_movements),
      'skus_without_ledger', (SELECT count(*) FROM product_inventory pi
        WHERE pi.stock_quantity > 0 AND NOT EXISTS (SELECT 1 FROM inventory_movements m
          WHERE m.product_id = pi.product_id AND m.size = pi.size)),
      'ledger_mismatches', (SELECT count(*) FROM product_inventory pi
        WHERE pi.stock_quantity <> COALESCE((SELECT m.new_quantity FROM inventory_movements m
          WHERE m.product_id = pi.product_id AND m.size = pi.size ORDER BY m.id DESC LIMIT 1), 0))),
    'notifications_24h', (SELECT count(*) FROM admin_notifications WHERE created_at >= now() - interval '24 hours'),
    'audit_entries_24h', (SELECT count(*) FROM admin_activity_log WHERE created_at >= now() - interval '24 hours')
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_log_export(p_report text, p_format text, p_rows integer, p_params jsonb DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_require('reports.export');
  IF p_format NOT IN ('csv', 'xlsx', 'pdf') THEN
    RAISE EXCEPTION 'Unknown export format %', p_format USING ERRCODE = 'P0001';
  END IF;
  PERFORM admin_audit('export.generated', 'report', left(p_report, 80), NULL, NULL,
    jsonb_build_object('format', p_format, 'rows', p_rows, 'params', p_params));
END;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.admin_require_any(text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_period_metrics(timestamptz, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_customer_base() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_period_metrics(timestamptz, timestamptz, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_customer_base() TO service_role;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.admin_kpis(timestamptz, timestamptz, timestamptz, timestamptz)',
    'public.admin_sales_timeseries(timestamptz, timestamptz, text, text)',
    'public.admin_sales_breakdown(timestamptz, timestamptz, text, integer)',
    'public.admin_product_performance(timestamptz, timestamptz, timestamptz, timestamptz)',
    'public.admin_product_analytics(text, timestamptz, timestamptz, text)',
    'public.admin_customer_list(text, uuid, text, integer, integer)',
    'public.admin_segment_summary()', 'public.admin_customer_profile(text)',
    'public.admin_customer_analytics(timestamptz, timestamptz, text, text)',
    'public.admin_conversion_funnel(timestamptz, timestamptz)',
    'public.admin_geo_breakdown(timestamptz, timestamptz)',
    'public.admin_finance_report(timestamptz, timestamptz, text, text)',
    'public.admin_refund_report(timestamptz, timestamptz)',
    'public.admin_discount_performance(timestamptz, timestamptz)',
    'public.admin_activity_feed(integer)', 'public.admin_global_search(text)',
    'public.admin_system_health()', 'public.admin_log_export(text, text, integer, jsonb)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;
