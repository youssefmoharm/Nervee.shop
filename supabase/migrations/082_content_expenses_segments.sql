-- Migration 082: storefront content management, operating expenses,
-- customer segments, upload hardening.
--
--   * site_content: what the storefront renders (public read). Admins edit
--     site_content_drafts, preview them in the dashboard, then publish; each
--     publish is kept in site_content_versions for rollback. The storefront
--     falls back to its built-in copy when a key has never been published,
--     so changes go live without a deploy and nothing breaks before then.
--   * operating_expenses: entered by finance; feeds net profit and payment
--     fee reporting (no estimated costs).
--   * customer_segments: transparent, editable rules evaluated server-side.
--   * Storage: product/collection image buckets get size and MIME limits and
--     permission-based write policies; new content-images bucket.

-- ---------------------------------------------------------------------------
-- 1. Content
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.site_content (
  key text PRIMARY KEY CHECK (key IN ('announcement_bar', 'home_hero', 'promo_banner', 'home_sections',
    'footer', 'contact', 'social', 'faq')),
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object' AND pg_column_size(content) <= 65536),
  version integer NOT NULL DEFAULT 1,
  published_at timestamptz NOT NULL DEFAULT now(),
  published_by uuid
);

CREATE TABLE IF NOT EXISTS public.site_content_drafts (
  key text PRIMARY KEY CHECK (key IN ('announcement_bar', 'home_hero', 'promo_banner', 'home_sections',
    'footer', 'contact', 'social', 'faq')),
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object' AND pg_column_size(content) <= 65536),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

CREATE TABLE IF NOT EXISTS public.site_content_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key text NOT NULL,
  version integer NOT NULL,
  content jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  published_by uuid,
  published_by_email text,
  UNIQUE (key, version)
);

ALTER TABLE public.site_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_content_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_content_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_content, public.site_content_drafts, public.site_content_versions FROM anon, authenticated;
GRANT SELECT ON public.site_content TO anon, authenticated;
GRANT SELECT ON public.site_content_drafts, public.site_content_versions TO authenticated;
DROP POLICY IF EXISTS "Anyone reads published content" ON public.site_content;
CREATE POLICY "Anyone reads published content" ON public.site_content FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Content editors read drafts" ON public.site_content_drafts;
CREATE POLICY "Content editors read drafts" ON public.site_content_drafts FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('content.write')) OR (SELECT public.admin_has_permission('content.publish')));
DROP POLICY IF EXISTS "Content editors read versions" ON public.site_content_versions;
CREATE POLICY "Content editors read versions" ON public.site_content_versions FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('content.write')) OR (SELECT public.admin_has_permission('content.publish')));
DROP TRIGGER IF EXISTS site_content_versions_immutable ON public.site_content_versions;
CREATE TRIGGER site_content_versions_immutable BEFORE UPDATE OR DELETE ON public.site_content_versions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_mutation();
DROP TRIGGER IF EXISTS site_content_versions_no_truncate ON public.site_content_versions;
CREATE TRIGGER site_content_versions_no_truncate BEFORE TRUNCATE ON public.site_content_versions
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_audit_mutation();

CREATE OR REPLACE FUNCTION public.admin_save_content_draft(p_key text, p_content jsonb)
RETURNS site_content_drafts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row site_content_drafts;
BEGIN
  PERFORM admin_require('content.write');
  IF p_content IS NULL OR jsonb_typeof(p_content) <> 'object' THEN
    RAISE EXCEPTION 'Content must be an object' USING ERRCODE = 'P0001';
  END IF;
  -- The storefront renders content as text and validates links; refuse
  -- script payloads outright as defence in depth.
  IF p_content::text ~* '(<\s*script|javascript\s*:|vbscript\s*:|data\s*:\s*text/html)' THEN
    RAISE EXCEPTION 'Content may not contain scripts or script URLs' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO site_content_drafts (key, content, updated_by) VALUES (p_key, p_content, auth.uid())
  ON CONFLICT (key) DO UPDATE SET content = EXCLUDED.content, updated_at = now(), updated_by = auth.uid()
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_publish_content(p_key text)
RETURNS site_content
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_draft site_content_drafts;
  v_old site_content;
  v_row site_content;
BEGIN
  PERFORM admin_require('content.publish');
  SELECT * INTO v_draft FROM site_content_drafts WHERE key = p_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is no draft to publish for %', p_key USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO v_old FROM site_content WHERE key = p_key FOR UPDATE;
  INSERT INTO site_content (key, content, version, published_at, published_by)
  VALUES (p_key, v_draft.content, COALESCE(v_old.version, 0) + 1, now(), auth.uid())
  ON CONFLICT (key) DO UPDATE SET content = EXCLUDED.content, version = EXCLUDED.version,
    published_at = EXCLUDED.published_at, published_by = EXCLUDED.published_by
  RETURNING * INTO v_row;
  INSERT INTO site_content_versions (key, version, content, published_by, published_by_email)
  VALUES (p_key, v_row.version, v_row.content, auth.uid(), (SELECT email FROM auth.users WHERE id = auth.uid()));
  DELETE FROM site_content_drafts WHERE key = p_key;
  PERFORM admin_audit('content.published', 'site_content', p_key,
    CASE WHEN v_old.key IS NOT NULL THEN jsonb_build_object('version', v_old.version, 'content', v_old.content) END,
    jsonb_build_object('version', v_row.version, 'content', v_row.content));
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_restore_content_version(p_key text, p_version integer)
RETURNS site_content
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_content jsonb;
BEGIN
  PERFORM admin_require('content.publish');
  SELECT content INTO v_content FROM site_content_versions WHERE key = p_key AND version = p_version;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Version % of % not found', p_version, p_key USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO site_content_drafts (key, content, updated_by) VALUES (p_key, v_content, auth.uid())
  ON CONFLICT (key) DO UPDATE SET content = EXCLUDED.content, updated_at = now(), updated_by = auth.uid();
  RETURN admin_publish_content(p_key);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_discard_content_draft(p_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_require('content.write');
  DELETE FROM site_content_drafts WHERE key = p_key;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Operating expenses
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.operating_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL CHECK (category IN ('marketing', 'shipping', 'payment_fees', 'packaging',
    'salaries', 'rent', 'software', 'other')),
  description text NOT NULL CHECK (char_length(description) BETWEEN 2 AND 200),
  amount integer NOT NULL CHECK (amount > 0 AND amount <= 100000000),
  incurred_on date NOT NULL CHECK (incurred_on BETWEEN DATE '2020-01-01' AND DATE '2100-01-01'),
  notes text CHECK (notes IS NULL OR char_length(notes) <= 500),
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_operating_expenses_date ON public.operating_expenses (incurred_on DESC);
ALTER TABLE public.operating_expenses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.operating_expenses FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.operating_expenses TO authenticated;
DROP POLICY IF EXISTS "Finance reads expenses" ON public.operating_expenses;
CREATE POLICY "Finance reads expenses" ON public.operating_expenses FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('finance.view')));
DROP POLICY IF EXISTS "Finance writes expenses" ON public.operating_expenses;
CREATE POLICY "Finance writes expenses" ON public.operating_expenses FOR ALL TO authenticated
  USING ((SELECT public.admin_has_permission('finance.write')))
  WITH CHECK ((SELECT public.admin_has_permission('finance.write')));
DROP TRIGGER IF EXISTS update_operating_expenses_updated_at ON public.operating_expenses;
CREATE TRIGGER update_operating_expenses_updated_at BEFORE UPDATE ON public.operating_expenses
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON public.operating_expenses;
CREATE TRIGGER trigger_log_admin_activity AFTER INSERT OR UPDATE OR DELETE ON public.operating_expenses
  FOR EACH ROW EXECUTE FUNCTION public.log_admin_activity();

-- ---------------------------------------------------------------------------
-- 3. Customer segments
-- ---------------------------------------------------------------------------
-- rules: {"min_orders": int, "max_orders": int, "min_spent": int, "max_spent": int,
--         "first_order_within_days": int, "last_order_within_days": int,
--         "no_order_within_days": int, "has_cancelled_orders": bool,
--         "registered": bool, "governorate": text}
CREATE TABLE IF NOT EXISTS public.customer_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (char_length(name) BETWEEN 2 AND 60),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
  rules jsonb NOT NULL CHECK (jsonb_typeof(rules) = 'object'),
  sort_order integer NOT NULL DEFAULT 100,
  is_system boolean NOT NULL DEFAULT false,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_segments_rules_keys CHECK (rules - ARRAY['min_orders', 'max_orders', 'min_spent',
    'max_spent', 'first_order_within_days', 'last_order_within_days', 'no_order_within_days',
    'has_cancelled_orders', 'registered', 'governorate'] = '{}'::jsonb)
);
INSERT INTO public.customer_segments (name, description, rules, sort_order, is_system) VALUES
  ('New customers', 'First order in the last 30 days.', '{"first_order_within_days": 30}', 1, true),
  ('Returning customers', 'Two or more orders.', '{"min_orders": 2}', 2, true),
  ('High-value customers', 'Spent EGP 5,000 or more (excluding cancelled and refunded orders).', '{"min_spent": 5000}', 3, true),
  ('Frequent buyers', 'Three or more orders, the latest within 180 days.', '{"min_orders": 3, "last_order_within_days": 180}', 4, true),
  ('Inactive customers', 'Ordered before, but nothing in the last 90 days.', '{"min_orders": 1, "no_order_within_days": 90}', 5, true),
  ('Customers with cancelled orders', 'At least one cancelled order.', '{"has_cancelled_orders": true}', 6, true)
ON CONFLICT (name) DO NOTHING;

ALTER TABLE public.customer_segments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_segments FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_segments TO authenticated;
DROP POLICY IF EXISTS "Customer viewers read segments" ON public.customer_segments;
CREATE POLICY "Customer viewers read segments" ON public.customer_segments FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('customers.view')) OR (SELECT public.admin_has_permission('analytics.view')));
DROP POLICY IF EXISTS "Segment editors write segments" ON public.customer_segments;
CREATE POLICY "Segment editors write segments" ON public.customer_segments FOR ALL TO authenticated
  USING ((SELECT public.admin_has_permission('customers.write')))
  WITH CHECK ((SELECT public.admin_has_permission('customers.write')));
DROP TRIGGER IF EXISTS update_customer_segments_updated_at ON public.customer_segments;
CREATE TRIGGER update_customer_segments_updated_at BEFORE UPDATE ON public.customer_segments
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON public.customer_segments;
CREATE TRIGGER trigger_log_admin_activity AFTER INSERT OR UPDATE OR DELETE ON public.customer_segments
  FOR EACH ROW EXECUTE FUNCTION public.log_admin_activity();

-- ---------------------------------------------------------------------------
-- 4. Storage hardening
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN
    RAISE NOTICE 'storage schema missing; bucket hardening skipped';
    RETURN;
  END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('content-images', 'content-images', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif'])
  ON CONFLICT (id) DO NOTHING;
  -- product-images keeps its own settings: the owner also uploads phone
  -- photos straight to Storage (per-size folders, migration 074), some of
  -- them as application/octet-stream, which a MIME or 5 MB limit would refuse.
  -- The dashboard checks type and size itself before uploading there.
  UPDATE storage.buckets SET file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif']
  WHERE id IN ('collection-images', 'content-images');

  DROP POLICY IF EXISTS "Admins write product-images" ON storage.objects;
  DROP POLICY IF EXISTS "Admins update product-images" ON storage.objects;
  DROP POLICY IF EXISTS "Admins delete product-images" ON storage.objects;
  DROP POLICY IF EXISTS "Admins write collection-images" ON storage.objects;
  DROP POLICY IF EXISTS "Product editors write catalog images" ON storage.objects;
  DROP POLICY IF EXISTS "Product editors update catalog images" ON storage.objects;
  DROP POLICY IF EXISTS "Product editors delete catalog images" ON storage.objects;
  DROP POLICY IF EXISTS "Public read content-images" ON storage.objects;
  DROP POLICY IF EXISTS "Content editors write content images" ON storage.objects;
  DROP POLICY IF EXISTS "Content editors delete content images" ON storage.objects;

  CREATE POLICY "Product editors write catalog images" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id IN ('product-images', 'collection-images')
      AND (SELECT public.admin_has_permission('products.write')));
  CREATE POLICY "Product editors update catalog images" ON storage.objects FOR UPDATE TO authenticated
    USING (bucket_id IN ('product-images', 'collection-images')
      AND (SELECT public.admin_has_permission('products.write')));
  CREATE POLICY "Product editors delete catalog images" ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id IN ('product-images', 'collection-images')
      AND (SELECT public.admin_has_permission('products.write')));
  CREATE POLICY "Public read content-images" ON storage.objects FOR SELECT
    USING (bucket_id = 'content-images');
  CREATE POLICY "Content editors write content images" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'content-images' AND (SELECT public.admin_has_permission('content.write')));
  CREATE POLICY "Content editors delete content images" ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'content-images' AND (SELECT public.admin_has_permission('content.write')));
END $$;

-- ---------------------------------------------------------------------------
-- 5. Privileges
-- ---------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.admin_save_content_draft(text, jsonb)', 'public.admin_publish_content(text)',
    'public.admin_restore_content_version(text, integer)', 'public.admin_discard_content_draft(text)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;
