-- Migration 076: catalog control and an inventory ledger.
--
--   * products: lifecycle status (draft / active / archived) kept in sync with
--     the storefront's is_active flag, SKU, short description, subcategory,
--     tags, SEO fields, weight, featured flag, ordered gallery with alt text.
--     Drafts are no longer readable by anon (unreleased products leaked
--     through the public API); archived products stay readable so old links,
--     carts and wishlists keep resolving (the storefront filters is_active).
--   * product_costs / order_item_costs: cost prices live in admin-only tables
--     (products is publicly readable with select('*'); order_items are
--     readable by the customer who placed the order). The unit cost is
--     captured when an order item is created so COGS stays historically true.
--   * inventory_movements: an append-only ledger written by a trigger on
--     product_inventory, so EVERY stock change (checkout, cancellation,
--     refund, admin adjustment, legacy RPC, direct write) is recorded with the
--     previous / new quantity, reason, note, order and the admin responsible.
--   * Admin RPCs: atomic product save, bulk actions, safe delete, stock
--     adjustments, thresholds, list / overview queries with server-side
--     aggregation and pagination.
--   * Size labels are free text since migration 069 (denim uses 30, 32 …);
--     size_sort_key orders them for display.

-- Display order of size labels: letter sizes (XXS … XXXL), then numeric
-- sizes by value (28, 30, 32 …), then any other label alphabetically.
CREATE OR REPLACE FUNCTION public.size_sort_key(p_size text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN array_position(ARRAY['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'], upper(btrim(p_size))) IS NOT NULL
      THEN '1-' || lpad(array_position(ARRAY['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'], upper(btrim(p_size)))::text, 2, '0')
    WHEN btrim(p_size) ~ '^[0-9]{1,4}([.][0-9]{1,2})?$'
      THEN '2-' || to_char(btrim(p_size)::numeric, 'FM0000.00')
    ELSE '3-' || lower(btrim(COALESCE(p_size, '')))
  END
$$;
COMMENT ON FUNCTION public.size_sort_key(text) IS
  'Sort key for size labels: letter sizes in garment order, then numeric sizes by value, then the rest.';

-- ---------------------------------------------------------------------------
-- 1. Product fields
-- ---------------------------------------------------------------------------
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS status text;
UPDATE public.products SET status = CASE WHEN is_active THEN 'active' ELSE 'archived' END
  WHERE status IS NULL;
ALTER TABLE public.products ALTER COLUMN status SET DEFAULT 'active';
ALTER TABLE public.products ALTER COLUMN status SET NOT NULL;
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sku text,
  ADD COLUMN IF NOT EXISTS short_description text,
  ADD COLUMN IF NOT EXISTS subcategory text,
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS seo_title text,
  ADD COLUMN IF NOT EXISTS seo_description text,
  ADD COLUMN IF NOT EXISTS weight_grams integer,
  ADD COLUMN IF NOT EXISTS is_featured boolean NOT NULL DEFAULT false,
  -- NULL (not '{}') when unset: the storefront falls back to color images.
  ADD COLUMN IF NOT EXISTS gallery text[],
  ADD COLUMN IF NOT EXISTS image_alts jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS published_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

UPDATE public.products SET published_at = COALESCE(published_at, created_at) WHERE status = 'active';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_status_check') THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_status_check CHECK (status IN ('draft', 'active', 'archived')),
      ADD CONSTRAINT products_sku_format CHECK (sku IS NULL OR sku ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
      ADD CONSTRAINT products_short_description_len CHECK (short_description IS NULL OR char_length(short_description) <= 300),
      ADD CONSTRAINT products_subcategory_len CHECK (subcategory IS NULL OR char_length(subcategory) <= 60),
      ADD CONSTRAINT products_seo_title_len CHECK (seo_title IS NULL OR char_length(seo_title) <= 70),
      ADD CONSTRAINT products_seo_description_len CHECK (seo_description IS NULL OR char_length(seo_description) <= 170),
      ADD CONSTRAINT products_weight_range CHECK (weight_grams IS NULL OR weight_grams BETWEEN 0 AND 100000),
      ADD CONSTRAINT products_tags_limit CHECK (cardinality(tags) <= 20),
      ADD CONSTRAINT products_gallery_limit CHECK (gallery IS NULL OR cardinality(gallery) BETWEEN 1 AND 12);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS products_sku_unique ON public.products (upper(sku)) WHERE sku IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_products_status ON public.products (status);
CREATE INDEX IF NOT EXISTS idx_products_featured ON public.products (is_featured) WHERE is_featured;

-- status <-> is_active. New code writes status; legacy code that flips
-- is_active still lands in a consistent state.
CREATE OR REPLACE FUNCTION public.sync_product_status()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_active IS FALSE AND NEW.status = 'active' THEN
      NEW.status := 'draft';
    END IF;
  ELSIF NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    NEW.status := CASE WHEN NEW.is_active THEN 'active' ELSE 'archived' END;
  END IF;
  NEW.is_active := (NEW.status = 'active');
  IF NEW.status = 'active' AND NEW.published_at IS NULL THEN
    NEW.published_at := now();
  END IF;
  NEW.archived_at := CASE WHEN NEW.status = 'archived'
    THEN COALESCE(CASE WHEN TG_OP = 'UPDATE' THEN OLD.archived_at END, now()) END;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS products_sync_status ON public.products;
CREATE TRIGGER products_sync_status BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.sync_product_status();

-- Drafts are private. (Policy was USING (true) TO public.)
DROP POLICY IF EXISTS "Public can view products" ON public.products;
CREATE POLICY "Public can view products" ON public.products FOR SELECT TO anon, authenticated
  USING (status <> 'draft');
DROP POLICY IF EXISTS "Public can view product colors" ON public.product_colors;
CREATE POLICY "Public can view product colors" ON public.product_colors FOR SELECT TO anon, authenticated
  USING (EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_colors.product_id AND p.status <> 'draft'));
DROP POLICY IF EXISTS "Admins read product colors" ON public.product_colors;
CREATE POLICY "Admins read product colors" ON public.product_colors FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('products.view')));
DROP POLICY IF EXISTS "Admins read inventory" ON public.product_inventory;
CREATE POLICY "Admins read inventory" ON public.product_inventory FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('inventory.view')) OR (SELECT public.admin_has_permission('products.view')));

-- ---------------------------------------------------------------------------
-- 2. Cost data (admin-only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_costs (
  product_id text PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  unit_cost integer NOT NULL CHECK (unit_cost >= 0 AND unit_cost <= 1000000),
  currency text NOT NULL DEFAULT 'EGP' CHECK (currency = 'EGP'),
  notes text CHECK (notes IS NULL OR char_length(notes) <= 300),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

CREATE TABLE IF NOT EXISTS public.order_item_costs (
  order_item_id uuid PRIMARY KEY REFERENCES public.order_items(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  unit_cost integer NOT NULL CHECK (unit_cost >= 0),
  -- at_order: copied from product_costs when the item was created.
  -- backfill_current_cost: an admin explicitly valued an older item at the
  -- product's cost at backfill time (an assumption the reports label).
  source text NOT NULL DEFAULT 'at_order' CHECK (source IN ('at_order', 'backfill_current_cost')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid
);
CREATE INDEX IF NOT EXISTS idx_order_item_costs_order ON public.order_item_costs (order_id);

ALTER TABLE public.product_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_item_costs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.product_costs, public.order_item_costs FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_costs TO authenticated;
GRANT SELECT ON public.order_item_costs TO authenticated;
DROP POLICY IF EXISTS "Finance reads product costs" ON public.product_costs;
CREATE POLICY "Finance reads product costs" ON public.product_costs FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('finance.view')));
DROP POLICY IF EXISTS "Finance writes product costs" ON public.product_costs;
CREATE POLICY "Finance writes product costs" ON public.product_costs FOR ALL TO authenticated
  USING ((SELECT public.admin_has_permission('finance.write')))
  WITH CHECK ((SELECT public.admin_has_permission('finance.write')));
DROP POLICY IF EXISTS "Finance reads order item costs" ON public.order_item_costs;
CREATE POLICY "Finance reads order item costs" ON public.order_item_costs FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('finance.view')));

DROP TRIGGER IF EXISTS trigger_log_admin_activity ON public.product_costs;
CREATE TRIGGER trigger_log_admin_activity AFTER INSERT OR UPDATE OR DELETE ON public.product_costs
  FOR EACH ROW EXECUTE FUNCTION public.log_admin_activity();
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON public.product_colors;
CREATE TRIGGER trigger_log_admin_activity AFTER INSERT OR UPDATE OR DELETE ON public.product_colors
  FOR EACH ROW EXECUTE FUNCTION public.log_admin_activity();
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON public.collections;
CREATE TRIGGER trigger_log_admin_activity AFTER INSERT OR UPDATE OR DELETE ON public.collections
  FOR EACH ROW EXECUTE FUNCTION public.log_admin_activity();
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON public.discount_codes;
CREATE TRIGGER trigger_log_admin_activity AFTER INSERT OR UPDATE OR DELETE ON public.discount_codes
  FOR EACH ROW EXECUTE FUNCTION public.log_admin_activity();

CREATE OR REPLACE FUNCTION public.capture_order_item_cost()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO order_item_costs (order_item_id, order_id, unit_cost, source)
  SELECT NEW.id, NEW.order_id, pc.unit_cost, 'at_order'
  FROM product_costs pc WHERE pc.product_id = NEW.product_id
  ON CONFLICT (order_item_id) DO NOTHING;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS capture_order_item_cost ON public.order_items;
CREATE TRIGGER capture_order_item_cost AFTER INSERT ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.capture_order_item_cost();

-- ---------------------------------------------------------------------------
-- 3. Inventory ledger
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inventory_movements (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id text NOT NULL,
  product_name text,
  size text NOT NULL,
  previous_quantity integer NOT NULL,
  new_quantity integer NOT NULL,
  delta integer GENERATED ALWAYS AS (new_quantity - previous_quantity) STORED,
  reason text NOT NULL CHECK (reason IN ('initial', 'restock', 'manual_adjustment', 'correction',
    'damaged', 'lost', 'return_restock', 'order_placed', 'order_cancelled', 'order_refunded',
    'product_deleted')),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  order_id uuid,
  actor_id uuid,
  actor_email text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_product ON public.inventory_movements (product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_created ON public.inventory_movements (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_reason ON public.inventory_movements (reason, created_at DESC);

ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_movements FROM anon, authenticated;
GRANT SELECT ON public.inventory_movements TO authenticated;
DROP POLICY IF EXISTS "Stock viewers read movements" ON public.inventory_movements;
CREATE POLICY "Stock viewers read movements" ON public.inventory_movements FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('inventory.view')));
DROP TRIGGER IF EXISTS inventory_movements_immutable ON public.inventory_movements;
CREATE TRIGGER inventory_movements_immutable BEFORE UPDATE OR DELETE ON public.inventory_movements
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_mutation();
DROP TRIGGER IF EXISTS inventory_movements_no_truncate ON public.inventory_movements;
CREATE TRIGGER inventory_movements_no_truncate BEFORE TRUNCATE ON public.inventory_movements
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_audit_mutation();

-- Context for the ledger comes from transaction-local settings, set by the
-- function performing the change:
--   nerve.inventory_reason, nerve.inventory_note, nerve.inventory_order_id,
--   nerve.actor_id (edge functions act as service_role for a verified admin)
CREATE OR REPLACE FUNCTION public.log_inventory_movement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reason text := NULLIF(current_setting('nerve.inventory_reason', true), '');
  v_note text := NULLIF(current_setting('nerve.inventory_note', true), '');
  v_order uuid := NULLIF(current_setting('nerve.inventory_order_id', true), '')::uuid;
  v_actor uuid := COALESCE(auth.uid(), NULLIF(current_setting('nerve.actor_id', true), '')::uuid);
  v_prev integer := CASE WHEN TG_OP = 'INSERT' THEN 0 ELSE OLD.stock_quantity END;
  v_new integer := CASE WHEN TG_OP = 'DELETE' THEN 0 ELSE NEW.stock_quantity END;
  v_product text := CASE WHEN TG_OP = 'DELETE' THEN OLD.product_id ELSE NEW.product_id END;
  v_size text := CASE WHEN TG_OP = 'DELETE' THEN OLD.size ELSE NEW.size END;
  v_email text;
BEGIN
  IF v_prev IS NOT DISTINCT FROM v_new THEN
    RETURN NULL;
  END IF;
  v_reason := COALESCE(v_reason, CASE TG_OP WHEN 'INSERT' THEN 'initial'
    WHEN 'DELETE' THEN 'product_deleted' ELSE 'manual_adjustment' END);
  SELECT email INTO v_email FROM auth.users WHERE id = v_actor;
  INSERT INTO inventory_movements (product_id, product_name, size, previous_quantity, new_quantity,
    reason, note, order_id, actor_id, actor_email)
  VALUES (v_product, (SELECT name FROM products WHERE id = v_product), v_size, COALESCE(v_prev, 0),
    COALESCE(v_new, 0), v_reason, v_note, v_order, v_actor, v_email);

  IF v_actor IS NOT NULL AND v_reason NOT IN ('order_placed', 'order_cancelled', 'order_refunded')
     AND EXISTS (SELECT 1 FROM admin_users WHERE user_id = v_actor) THEN
    PERFORM admin_audit('inventory.adjusted', 'product_inventory', v_product || ':' || v_size,
      jsonb_build_object('stock_quantity', v_prev), jsonb_build_object('stock_quantity', v_new),
      jsonb_build_object('reason', v_reason, 'note', v_note, 'size', v_size), v_actor);
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS log_inventory_movement ON public.product_inventory;
CREATE TRIGGER log_inventory_movement AFTER INSERT OR UPDATE OF stock_quantity OR DELETE
  ON public.product_inventory FOR EACH ROW EXECUTE FUNCTION public.log_inventory_movement();
-- The ledger trigger writes the (reason-aware) audit entry for stock changes.
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON public.product_inventory;

-- Opening balance so history starts from today's real stock.
INSERT INTO public.inventory_movements (product_id, product_name, size, previous_quantity, new_quantity, reason, note)
SELECT pi.product_id, p.name, pi.size, 0, pi.stock_quantity, 'initial', 'Opening balance (ledger introduced)'
FROM public.product_inventory pi JOIN public.products p ON p.id = pi.product_id
WHERE pi.stock_quantity > 0
  AND NOT EXISTS (SELECT 1 FROM public.inventory_movements m WHERE m.product_id = pi.product_id AND m.size = pi.size);

-- ---------------------------------------------------------------------------
-- 4. Product RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_save_product(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id text := NULLIF(trim(p->>'id'), '');
  v_old products;
  v_is_new boolean;
  v_name text := trim(COALESCE(p->>'name', ''));
  v_slug text := lower(trim(COALESCE(p->>'slug', '')));
  v_status text := COALESCE(NULLIF(p->>'status', ''), 'draft');
  v_price integer;
  v_compare integer;
  v_weight integer;
  v_sku text := NULLIF(upper(trim(COALESCE(p->>'sku', ''))), '');
  v_tags text[];
  v_gallery text[];
  v_care jsonb := COALESCE(p->'care', '[]'::jsonb);
  v_colors jsonb := COALESCE(p->'colors', '[]'::jsonb);
  v_sizes jsonb := COALESCE(p->'sizes', '[]'::jsonb);
  v_color jsonb;
  v_size jsonb;
  v_size_names text[];
  v_i integer := 0;
  v_url text;
  v_qty integer;
BEGIN
  PERFORM admin_require('products.write');

  BEGIN
    v_price := (p->>'price')::integer;
    v_compare := NULLIF(p->>'compare_at_price', '')::integer;
    v_weight := NULLIF(p->>'weight_grams', '')::integer;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'Prices and weight must be whole numbers' USING ERRCODE = 'P0001';
  END;

  IF char_length(v_name) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'Name must be 2-120 characters' USING ERRCODE = 'P0001';
  END IF;
  IF v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR char_length(v_slug) > 120 THEN
    RAISE EXCEPTION 'URL handle may only contain lowercase letters, numbers and single hyphens' USING ERRCODE = 'P0001';
  END IF;
  IF v_status NOT IN ('draft', 'active', 'archived') THEN
    RAISE EXCEPTION 'Invalid status %', v_status USING ERRCODE = 'P0001';
  END IF;
  IF v_price IS NULL OR v_price < 1 OR v_price > 1000000 THEN
    RAISE EXCEPTION 'Price must be between 1 and 1,000,000 EGP' USING ERRCODE = 'P0001';
  END IF;
  IF v_compare IS NOT NULL AND v_compare <= v_price THEN
    RAISE EXCEPTION 'Original price must be higher than the selling price' USING ERRCODE = 'P0001';
  END IF;
  IF (p->>'category') IS NULL OR (p->>'category') NOT IN ('T-Shirts', 'Hoodies', 'Pants', 'Denim', 'Tops', 'Jackets', 'Caps', 'Accessories') THEN
    RAISE EXCEPTION 'Choose a valid category' USING ERRCODE = 'P0001';
  END IF;
  IF jsonb_typeof(v_care) <> 'array' OR jsonb_typeof(v_colors) <> 'array' OR jsonb_typeof(v_sizes) <> 'array' THEN
    RAISE EXCEPTION 'care, colors and sizes must be arrays' USING ERRCODE = 'P0001';
  END IF;
  SELECT COALESCE(array_agg(DISTINCT lower(trim(t))) FILTER (WHERE trim(t) <> ''), '{}') INTO v_tags
  FROM jsonb_array_elements_text(COALESCE(p->'tags', '[]'::jsonb)) t;
  IF EXISTS (SELECT 1 FROM unnest(v_tags) t WHERE char_length(t) > 40) THEN
    RAISE EXCEPTION 'Tags must be 40 characters or fewer' USING ERRCODE = 'P0001';
  END IF;
  SELECT array_agg(u ORDER BY ord) INTO v_gallery
  FROM jsonb_array_elements_text(COALESCE(p->'gallery', '[]'::jsonb)) WITH ORDINALITY AS g(u, ord)
  WHERE trim(u) <> '';
  IF EXISTS (SELECT 1 FROM unnest(COALESCE(v_gallery, '{}')) u WHERE u !~ '^(https://|/)') THEN
    RAISE EXCEPTION 'Gallery images must be https:// URLs or site paths' USING ERRCODE = 'P0001';
  END IF;
  SELECT array_agg(s->>'size') INTO v_size_names FROM jsonb_array_elements(v_sizes) s;
  -- Size labels are free text since migration 069 (denim uses 30, 32 …):
  -- 1-12 characters, letters, numbers, spaces and . / + -
  IF EXISTS (SELECT 1 FROM unnest(COALESCE(v_size_names, '{}')) s
             WHERE s IS NULL OR s !~ '^[A-Za-z0-9]([A-Za-z0-9 ./+-]{0,10}[A-Za-z0-9.+])?$') THEN
    RAISE EXCEPTION 'Sizes must be 1-12 letters, numbers, spaces or . / + - (for example M or 32)' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM unnest(COALESCE(v_size_names, '{}')) s) <>
     (SELECT count(DISTINCT upper(s)) FROM unnest(COALESCE(v_size_names, '{}')) s) THEN
    RAISE EXCEPTION 'Each size may only be listed once' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(v_colors) c) <>
     (SELECT count(DISTINCT lower(trim(c->>'name'))) FROM jsonb_array_elements(v_colors) c) THEN
    RAISE EXCEPTION 'Each color may only be listed once' USING ERRCODE = 'P0001';
  END IF;
  FOR v_color IN SELECT * FROM jsonb_array_elements(v_colors) LOOP
    IF char_length(trim(COALESCE(v_color->>'name', ''))) NOT BETWEEN 1 AND 40
       OR COALESCE(v_color->>'hex', '') !~ '^#[0-9A-Fa-f]{6}$' THEN
      RAISE EXCEPTION 'Each color needs a name and a #RRGGBB hex value' USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(v_color->>'image', '') <> '' AND (v_color->>'image') !~ '^(https://|/)' THEN
      RAISE EXCEPTION 'Color images must be https:// URLs or site paths' USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  -- Publishing needs a sellable listing.
  IF v_status = 'active' THEN
    IF char_length(trim(COALESCE(p->>'description', ''))) < 10 THEN
      RAISE EXCEPTION 'Add a description (10+ characters) before publishing' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_colors) c WHERE COALESCE(c->>'image', '') <> '') THEN
      RAISE EXCEPTION 'Add at least one color with an image before publishing' USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_array_length(v_sizes) = 0 THEN
      RAISE EXCEPTION 'Add at least one size before publishing' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF v_sku IS NOT NULL AND EXISTS (SELECT 1 FROM products WHERE upper(sku) = v_sku AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'SKU % is already used by another product', v_sku USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM products WHERE slug = v_slug AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'URL handle "%" is already used by another product', v_slug USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM products WHERE lower(name) = lower(v_name) AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'A product named "%" already exists', v_name USING ERRCODE = 'P0001';
  END IF;
  IF (p ? 'unit_cost') AND NOT admin_has_permission('finance.write') THEN
    RAISE EXCEPTION 'Permission denied: finance.write required to set cost prices' USING ERRCODE = '42501';
  END IF;

  v_is_new := v_id IS NULL;
  IF v_is_new THEN
    v_id := v_slug;
    WHILE EXISTS (SELECT 1 FROM products WHERE id = v_id) LOOP
      v_i := v_i + 1;
      v_id := v_slug || '-' || v_i;
    END LOOP;
  ELSE
    SELECT * INTO v_old FROM products WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product not found' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  INSERT INTO products (id, slug, name, category, subcategory, collection_id, price, compare_at_price,
    badge, is_best_seller, is_featured, status, description, short_description, material, care,
    fit_notes, sku, tags, seo_title, seo_description, weight_grams, gallery, image_alts)
  VALUES (v_id, v_slug, v_name, p->>'category', NULLIF(trim(p->>'subcategory'), ''),
    NULLIF(p->>'collection_id', ''), v_price, v_compare, NULLIF(p->>'badge', ''),
    COALESCE((p->>'is_best_seller')::boolean, false), COALESCE((p->>'is_featured')::boolean, false),
    v_status, COALESCE(p->>'description', ''), NULLIF(trim(p->>'short_description'), ''),
    COALESCE(p->>'material', ''), v_care, NULLIF(trim(p->>'fit_notes'), ''), v_sku, v_tags,
    NULLIF(trim(p->>'seo_title'), ''), NULLIF(trim(p->>'seo_description'), ''), v_weight,
    v_gallery, COALESCE(p->'image_alts', '{}'::jsonb))
  ON CONFLICT (id) DO UPDATE SET
    slug = EXCLUDED.slug, name = EXCLUDED.name, category = EXCLUDED.category,
    subcategory = EXCLUDED.subcategory, collection_id = EXCLUDED.collection_id,
    price = EXCLUDED.price, compare_at_price = EXCLUDED.compare_at_price, badge = EXCLUDED.badge,
    is_best_seller = EXCLUDED.is_best_seller, is_featured = EXCLUDED.is_featured,
    status = EXCLUDED.status, description = EXCLUDED.description,
    short_description = EXCLUDED.short_description, material = EXCLUDED.material,
    care = EXCLUDED.care, fit_notes = EXCLUDED.fit_notes, sku = EXCLUDED.sku, tags = EXCLUDED.tags,
    seo_title = EXCLUDED.seo_title, seo_description = EXCLUDED.seo_description,
    weight_grams = EXCLUDED.weight_grams, gallery = EXCLUDED.gallery, image_alts = EXCLUDED.image_alts;

  -- Colors: replace the set, keeping order.
  DELETE FROM product_colors WHERE product_id = v_id
    AND lower(name) NOT IN (SELECT lower(trim(c->>'name')) FROM jsonb_array_elements(v_colors) c);
  v_i := 0;
  FOR v_color IN SELECT * FROM jsonb_array_elements(v_colors) LOOP
    INSERT INTO product_colors (product_id, name, hex, image, hover_image, sort_order)
    VALUES (v_id, trim(v_color->>'name'), v_color->>'hex', COALESCE(v_color->>'image', ''),
      NULLIF(v_color->>'hover_image', ''), v_i)
    ON CONFLICT (product_id, name) DO UPDATE SET hex = EXCLUDED.hex, image = EXCLUDED.image,
      hover_image = EXCLUDED.hover_image, sort_order = EXCLUDED.sort_order;
    v_i := v_i + 1;
  END LOOP;

  -- Sizes: new sizes get their opening stock through the ledger; existing
  -- sizes keep stock (stock changes go through admin_adjust_inventory).
  -- Removing a size that still holds stock is refused.
  IF EXISTS (SELECT 1 FROM product_inventory WHERE product_id = v_id AND stock_quantity > 0
             AND size <> ALL (COALESCE(v_size_names, '{}'))) THEN
    RAISE EXCEPTION 'Set the stock of a size to 0 before removing it' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM product_inventory WHERE product_id = v_id AND size <> ALL (COALESCE(v_size_names, '{}'));
  FOR v_size IN SELECT * FROM jsonb_array_elements(v_sizes) LOOP
    v_qty := GREATEST(COALESCE(NULLIF(v_size->>'initial_quantity', '')::integer, 0), 0);
    IF NOT EXISTS (SELECT 1 FROM product_inventory WHERE product_id = v_id AND size = v_size->>'size') THEN
      IF v_qty > 0 AND NOT (admin_has_permission('inventory.write') OR v_is_new) THEN
        RAISE EXCEPTION 'Permission denied: inventory.write required to add stock' USING ERRCODE = '42501';
      END IF;
      PERFORM set_config('nerve.inventory_reason', 'initial', true);
      PERFORM set_config('nerve.inventory_note', 'Size added in product editor', true);
      INSERT INTO product_inventory (product_id, size, stock_quantity, in_stock, low_stock_threshold)
      VALUES (v_id, v_size->>'size', v_qty, v_qty > 0,
        COALESCE(NULLIF(v_size->>'low_stock_threshold', '')::integer, 5));
    ELSIF NULLIF(v_size->>'low_stock_threshold', '') IS NOT NULL THEN
      UPDATE product_inventory SET low_stock_threshold = GREATEST((v_size->>'low_stock_threshold')::integer, 0)
      WHERE product_id = v_id AND size = v_size->>'size';
    END IF;
  END LOOP;
  PERFORM set_config('nerve.inventory_reason', '', true);
  PERFORM set_config('nerve.inventory_note', '', true);

  IF p ? 'unit_cost' THEN
    IF NULLIF(p->>'unit_cost', '') IS NULL THEN
      DELETE FROM product_costs WHERE product_id = v_id;
    ELSE
      INSERT INTO product_costs (product_id, unit_cost, updated_by)
      VALUES (v_id, (p->>'unit_cost')::integer, auth.uid())
      ON CONFLICT (product_id) DO UPDATE SET unit_cost = EXCLUDED.unit_cost,
        updated_at = now(), updated_by = auth.uid();
    END IF;
  END IF;

  IF NOT v_is_new AND v_old.price IS DISTINCT FROM v_price THEN
    PERFORM admin_audit('product.price_changed', 'products', v_id,
      jsonb_build_object('price', v_old.price, 'compare_at_price', v_old.compare_at_price),
      jsonb_build_object('price', v_price, 'compare_at_price', v_compare));
  END IF;

  RETURN jsonb_build_object('id', v_id, 'slug', v_slug, 'created', v_is_new);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_bulk_update_products(p_ids text[], p_action text, p_value jsonb DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
  v_pct numeric;
  v_text text;
BEGIN
  PERFORM admin_require('products.write');
  IF p_ids IS NULL OR cardinality(p_ids) = 0 OR cardinality(p_ids) > 500 THEN
    RAISE EXCEPTION 'Select between 1 and 500 products' USING ERRCODE = 'P0001';
  END IF;

  CASE p_action
  WHEN 'set_status' THEN
    v_text := p_value->>'status';
    IF v_text NOT IN ('draft', 'active', 'archived') THEN
      RAISE EXCEPTION 'Invalid status' USING ERRCODE = 'P0001';
    END IF;
    IF v_text = 'active' AND EXISTS (
      SELECT 1 FROM products p WHERE p.id = ANY (p_ids) AND (
        char_length(trim(p.description)) < 10
        OR NOT EXISTS (SELECT 1 FROM product_colors c WHERE c.product_id = p.id AND c.image <> '')
        OR NOT EXISTS (SELECT 1 FROM product_inventory i WHERE i.product_id = p.id))) THEN
      RAISE EXCEPTION 'Some selected products are incomplete (description, color image or sizes missing) and cannot be published' USING ERRCODE = 'P0001';
    END IF;
    UPDATE products SET status = v_text WHERE id = ANY (p_ids) AND status <> v_text;
  WHEN 'set_featured' THEN
    UPDATE products SET is_featured = (p_value->>'value')::boolean WHERE id = ANY (p_ids);
  WHEN 'set_category' THEN
    v_text := p_value->>'category';
    IF v_text NOT IN ('T-Shirts', 'Hoodies', 'Pants', 'Denim', 'Tops', 'Jackets', 'Caps', 'Accessories') THEN
      RAISE EXCEPTION 'Choose a valid category' USING ERRCODE = 'P0001';
    END IF;
    UPDATE products SET category = v_text WHERE id = ANY (p_ids);
  WHEN 'set_collection' THEN
    v_text := NULLIF(p_value->>'collection_id', '');
    IF v_text IS NOT NULL AND NOT EXISTS (SELECT 1 FROM collections WHERE id = v_text) THEN
      RAISE EXCEPTION 'Collection not found' USING ERRCODE = 'P0001';
    END IF;
    UPDATE products SET collection_id = v_text WHERE id = ANY (p_ids);
  WHEN 'add_tag', 'remove_tag' THEN
    v_text := lower(trim(p_value->>'tag'));
    IF v_text IS NULL OR v_text = '' OR char_length(v_text) > 40 THEN
      RAISE EXCEPTION 'Enter a tag (max 40 characters)' USING ERRCODE = 'P0001';
    END IF;
    IF p_action = 'add_tag' THEN
      UPDATE products SET tags = array_append(tags, v_text) WHERE id = ANY (p_ids) AND NOT (v_text = ANY (tags));
    ELSE
      UPDATE products SET tags = array_remove(tags, v_text) WHERE id = ANY (p_ids);
    END IF;
  WHEN 'adjust_price_percent' THEN
    v_pct := (p_value->>'percent')::numeric;
    IF v_pct IS NULL OR v_pct < -90 OR v_pct > 500 OR v_pct = 0 THEN
      RAISE EXCEPTION 'Percent change must be between -90 and 500 (not 0)' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO admin_activity_log (user_id, user_email, action, resource_type, resource_id, old_value, new_value, metadata)
    SELECT auth.uid(), COALESCE((SELECT email FROM auth.users WHERE id = auth.uid()), 'unknown'),
      'product.price_changed', 'products', p.id, jsonb_build_object('price', p.price),
      jsonb_build_object('price', GREATEST(1, round(p.price * (1 + v_pct / 100))::integer)),
      jsonb_build_object('bulk', true, 'percent', v_pct)
    FROM products p WHERE p.id = ANY (p_ids);
    UPDATE products SET price = GREATEST(1, round(price * (1 + v_pct / 100))::integer),
      compare_at_price = CASE WHEN compare_at_price IS NOT NULL
        AND compare_at_price > GREATEST(1, round(price * (1 + v_pct / 100))::integer)
        THEN compare_at_price END
    WHERE id = ANY (p_ids);
  WHEN 'set_price' THEN
    IF (p_value->>'price')::integer IS NULL OR (p_value->>'price')::integer < 1 THEN
      RAISE EXCEPTION 'Enter a price of at least 1 EGP' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO admin_activity_log (user_id, user_email, action, resource_type, resource_id, old_value, new_value, metadata)
    SELECT auth.uid(), COALESCE((SELECT email FROM auth.users WHERE id = auth.uid()), 'unknown'),
      'product.price_changed', 'products', p.id, jsonb_build_object('price', p.price),
      jsonb_build_object('price', (p_value->>'price')::integer), jsonb_build_object('bulk', true)
    FROM products p WHERE p.id = ANY (p_ids);
    UPDATE products SET price = (p_value->>'price')::integer,
      compare_at_price = CASE WHEN compare_at_price > (p_value->>'price')::integer THEN compare_at_price END
    WHERE id = ANY (p_ids);
  ELSE
    RAISE EXCEPTION 'Unknown bulk action %', p_action USING ERRCODE = 'P0001';
  END CASE;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- Hard-deletes products without order history; archives the rest (deleting
-- them would null out order_items.product_id and cascade reviews away).
CREATE OR REPLACE FUNCTION public.admin_delete_products(p_ids text[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer;
  v_archived integer;
BEGIN
  PERFORM admin_require('products.write');
  IF p_ids IS NULL OR cardinality(p_ids) = 0 OR cardinality(p_ids) > 500 THEN
    RAISE EXCEPTION 'Select between 1 and 500 products' USING ERRCODE = 'P0001';
  END IF;
  UPDATE products SET status = 'archived'
  WHERE id = ANY (p_ids) AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.product_id = products.id);
  GET DIAGNOSTICS v_archived = ROW_COUNT;
  PERFORM set_config('nerve.inventory_reason', 'product_deleted', true);
  DELETE FROM products
  WHERE id = ANY (p_ids) AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.product_id = products.id);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  PERFORM set_config('nerve.inventory_reason', '', true);
  RETURN jsonb_build_object('deleted', v_deleted, 'archived', v_archived);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Inventory RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_adjust_inventory(
  p_product_id text, p_size text, p_mode text, p_quantity integer,
  p_reason text DEFAULT 'manual_adjustment', p_note text DEFAULT NULL)
RETURNS product_inventory
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row product_inventory;
  v_new integer;
BEGIN
  PERFORM admin_require('inventory.write');
  IF p_mode NOT IN ('set', 'add', 'remove') THEN
    RAISE EXCEPTION 'Mode must be set, add or remove' USING ERRCODE = 'P0001';
  END IF;
  IF p_reason NOT IN ('restock', 'manual_adjustment', 'correction', 'damaged', 'lost', 'return_restock', 'initial') THEN
    RAISE EXCEPTION 'Invalid adjustment reason %', p_reason USING ERRCODE = 'P0001';
  END IF;
  IF p_quantity IS NULL OR p_quantity < 0 OR p_quantity > 100000 THEN
    RAISE EXCEPTION 'Quantity must be between 0 and 100,000' USING ERRCODE = 'P0001';
  END IF;
  IF p_mode IN ('add', 'remove') AND p_quantity = 0 THEN
    RAISE EXCEPTION 'Enter a quantity greater than 0' USING ERRCODE = 'P0001';
  END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 500 THEN
    RAISE EXCEPTION 'Note must be 500 characters or fewer' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_row FROM product_inventory WHERE product_id = p_product_id AND size = p_size FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This product has no size % — add the size in the product editor first', p_size USING ERRCODE = 'P0001';
  END IF;

  v_new := CASE p_mode WHEN 'set' THEN p_quantity
    WHEN 'add' THEN v_row.stock_quantity + p_quantity
    ELSE v_row.stock_quantity - p_quantity END;
  IF v_new < 0 THEN
    RAISE EXCEPTION 'Cannot remove % units: only % in stock', p_quantity, v_row.stock_quantity USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('nerve.inventory_reason', p_reason, true);
  PERFORM set_config('nerve.inventory_note', COALESCE(trim(p_note), ''), true);
  UPDATE product_inventory SET stock_quantity = v_new, in_stock = v_new > 0
  WHERE id = v_row.id RETURNING * INTO v_row;
  PERFORM set_config('nerve.inventory_reason', '', true);
  PERFORM set_config('nerve.inventory_note', '', true);
  RETURN v_row;
END;
$$;

-- p_changes: [{"product_id": "...", "size": "M", "mode": "add", "quantity": 5}, ...]
CREATE OR REPLACE FUNCTION public.admin_bulk_adjust_inventory(p_changes jsonb, p_reason text, p_note text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_change jsonb;
  v_count integer := 0;
BEGIN
  PERFORM admin_require('inventory.write');
  IF jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 OR jsonb_array_length(p_changes) > 500 THEN
    RAISE EXCEPTION 'Provide between 1 and 500 stock changes' USING ERRCODE = 'P0001';
  END IF;
  -- Deterministic lock order.
  FOR v_change IN SELECT c FROM jsonb_array_elements(p_changes) c ORDER BY c->>'product_id', c->>'size' LOOP
    PERFORM admin_adjust_inventory(v_change->>'product_id', v_change->>'size', v_change->>'mode',
      (v_change->>'quantity')::integer, p_reason, p_note);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_low_stock_threshold(p_product_id text, p_size text, p_threshold integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  PERFORM admin_require('inventory.write');
  IF p_threshold IS NULL OR p_threshold < 0 OR p_threshold > 10000 THEN
    RAISE EXCEPTION 'Threshold must be between 0 and 10,000' USING ERRCODE = 'P0001';
  END IF;
  UPDATE product_inventory SET low_stock_threshold = p_threshold
  WHERE product_id = p_product_id AND (p_size IS NULL OR size = p_size);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  PERFORM admin_audit('inventory.threshold_changed', 'product_inventory',
    p_product_id || COALESCE(':' || p_size, ''), NULL, jsonb_build_object('low_stock_threshold', p_threshold));
  RETURN v_count;
END;
$$;

-- Stock the storefront can sell is product_inventory.stock_quantity (it is
-- decremented at checkout). Units in placed / processing orders are
-- "reserved": sold but not yet shipped, so still physically on hand.
CREATE OR REPLACE FUNCTION public.admin_inventory_overview(
  p_search text DEFAULT NULL, p_category text DEFAULT NULL, p_stock text DEFAULT NULL,
  p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_can_cost boolean := admin_has_permission('finance.view');
  v_summary jsonb;
  v_rows jsonb;
  v_total integer;
  v_q text := NULLIF(trim(p_search), '');
BEGIN
  PERFORM admin_require('inventory.view');
  p_limit := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);

  WITH lv AS (
    SELECT l.*, p.name, p.slug, p.sku, p.category, p.status, p.price, pc.unit_cost
    FROM (SELECT pi.product_id, pi.size, pi.stock_quantity AS available,
            COALESCE(pi.low_stock_threshold, 5) AS threshold,
            COALESCE((SELECT sum(oi.quantity) FROM order_items oi JOIN orders o ON o.id = oi.order_id
              WHERE o.status IN ('placed', 'processing') AND oi.product_id = pi.product_id
                AND oi.size = pi.size), 0)::integer AS reserved
          FROM product_inventory pi) l
    JOIN products p ON p.id = l.product_id
    LEFT JOIN product_costs pc ON pc.product_id = l.product_id
    WHERE p.status <> 'archived'
  )
  SELECT jsonb_build_object(
    'skus', count(*),
    'products', count(DISTINCT product_id),
    'available_units', COALESCE(sum(available), 0),
    'reserved_units', COALESCE(sum(reserved), 0),
    'on_hand_units', COALESCE(sum(available + reserved), 0),
    'out_of_stock_skus', count(*) FILTER (WHERE available = 0),
    'low_stock_skus', count(*) FILTER (WHERE available > 0 AND available <= threshold),
    'retail_value', COALESCE(sum((available + reserved)::bigint * price), 0),
    'cost_value', CASE WHEN v_can_cost THEN COALESCE(sum((available + reserved)::bigint * unit_cost) FILTER (WHERE unit_cost IS NOT NULL), 0) END,
    'cost_coverage_units', CASE WHEN v_can_cost THEN COALESCE(sum(available + reserved) FILTER (WHERE unit_cost IS NOT NULL), 0) END
  ) INTO v_summary FROM lv;

  WITH per_product AS (
    SELECT p.id, p.name, p.slug, p.sku, p.category, p.status, p.price,
      (SELECT pc2.image FROM product_colors pc2 WHERE pc2.product_id = p.id ORDER BY pc2.sort_order LIMIT 1) AS image,
      jsonb_agg(jsonb_build_object('size', pi.size, 'available', pi.stock_quantity,
        'reserved', COALESCE(res.reserved, 0), 'threshold', COALESCE(pi.low_stock_threshold, 5))
        ORDER BY public.size_sort_key(pi.size)) AS sizes,
      sum(pi.stock_quantity)::integer AS available,
      COALESCE(sum(res.reserved), 0)::integer AS reserved,
      bool_or(pi.stock_quantity = 0) AS any_out,
      bool_or(pi.stock_quantity > 0 AND pi.stock_quantity <= COALESCE(pi.low_stock_threshold, 5)) AS any_low,
      CASE WHEN v_can_cost THEN (SELECT unit_cost FROM product_costs WHERE product_id = p.id) END AS unit_cost
    FROM products p
    JOIN product_inventory pi ON pi.product_id = p.id
    LEFT JOIN (SELECT oi.product_id, oi.size, sum(oi.quantity) AS reserved
               FROM order_items oi JOIN orders o ON o.id = oi.order_id
               WHERE o.status IN ('placed', 'processing') GROUP BY 1, 2) res
      ON res.product_id = pi.product_id AND res.size = pi.size
    WHERE p.status <> 'archived'
      AND (v_q IS NULL OR p.name ILIKE '%' || v_q || '%' OR p.sku ILIKE '%' || v_q || '%' OR p.id ILIKE '%' || v_q || '%')
      AND (p_category IS NULL OR p.category = p_category)
    GROUP BY p.id
  ), filtered AS (
    SELECT * FROM per_product
    WHERE p_stock IS NULL
       OR (p_stock = 'out' AND any_out)
       OR (p_stock = 'low' AND any_low)
       OR (p_stock = 'attention' AND (any_out OR any_low))
       OR (p_stock = 'healthy' AND NOT any_out AND NOT any_low)
  )
  SELECT (SELECT count(*) FROM filtered),
    COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.any_out DESC, f.any_low DESC, f.available, f.name)
      FROM (SELECT * FROM filtered ORDER BY any_out DESC, any_low DESC, available, name
            LIMIT p_limit OFFSET GREATEST(p_offset, 0)) f), '[]'::jsonb)
  INTO v_total, v_rows;

  RETURN jsonb_build_object('summary', v_summary, 'total', v_total, 'rows', v_rows);
END;
$$;

-- Product list with stock and sales aggregates (server-side pagination).
CREATE OR REPLACE FUNCTION public.admin_product_list(
  p_search text DEFAULT NULL, p_category text DEFAULT NULL, p_status text DEFAULT NULL,
  p_stock text DEFAULT NULL, p_sort text DEFAULT 'created_desc',
  p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_q text := NULLIF(trim(p_search), '');
  v_total integer;
  v_rows jsonb;
BEGIN
  PERFORM admin_require('products.view');
  p_limit := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 200);

  WITH base AS (
    SELECT p.id, p.name, p.slug, p.sku, p.category, p.subcategory, p.price, p.compare_at_price,
      p.status, p.is_featured, p.is_best_seller, p.badge, p.created_at, p.updated_at, p.tags,
      COALESCE(p.gallery[1], (SELECT c.image FROM product_colors c WHERE c.product_id = p.id ORDER BY c.sort_order LIMIT 1)) AS image,
      COALESCE(inv.stock, 0)::integer AS stock,
      COALESCE(inv.sizes, 0)::integer AS sizes,
      COALESCE(inv.out_sizes, 0)::integer AS out_sizes,
      COALESCE(inv.low_sizes, 0)::integer AS low_sizes,
      COALESCE(s.units, 0)::integer AS units_sold,
      COALESCE(s.revenue, 0)::bigint AS revenue
    FROM products p
    LEFT JOIN (SELECT product_id, sum(stock_quantity) AS stock, count(*) AS sizes,
                 count(*) FILTER (WHERE stock_quantity = 0) AS out_sizes,
                 count(*) FILTER (WHERE stock_quantity > 0 AND stock_quantity <= COALESCE(low_stock_threshold, 5)) AS low_sizes
               FROM product_inventory GROUP BY product_id) inv ON inv.product_id = p.id
    LEFT JOIN (SELECT oi.product_id, sum(oi.quantity) AS units, sum(oi.subtotal) AS revenue
               FROM order_items oi JOIN orders o ON o.id = oi.order_id
               WHERE o.status NOT IN ('cancelled') GROUP BY oi.product_id) s ON s.product_id = p.id
    WHERE (v_q IS NULL OR p.name ILIKE '%' || v_q || '%' OR p.sku ILIKE '%' || v_q || '%'
           OR p.id ILIKE '%' || v_q || '%' OR v_q = ANY (p.tags))
      AND (p_category IS NULL OR p.category = p_category)
      AND (p_status IS NULL OR p.status = p_status)
  ), filtered AS (
    SELECT * FROM base
    WHERE p_stock IS NULL
       OR (p_stock = 'out' AND (stock = 0 OR out_sizes > 0))
       OR (p_stock = 'low' AND low_sizes > 0)
       OR (p_stock = 'in' AND stock > 0)
  )
  SELECT (SELECT count(*) FROM filtered),
    COALESCE((SELECT jsonb_agg(to_jsonb(f)) FROM (
      SELECT * FROM filtered ORDER BY
        CASE WHEN p_sort = 'name_asc' THEN name END ASC,
        CASE WHEN p_sort = 'price_desc' THEN price END DESC,
        CASE WHEN p_sort = 'price_asc' THEN price END ASC,
        CASE WHEN p_sort = 'stock_asc' THEN stock END ASC,
        CASE WHEN p_sort = 'sold_desc' THEN units_sold END DESC,
        CASE WHEN p_sort = 'revenue_desc' THEN revenue END DESC,
        CASE WHEN p_sort = 'created_asc' THEN created_at END ASC,
        created_at DESC, id
      LIMIT p_limit OFFSET GREATEST(p_offset, 0)) f), '[]'::jsonb)
  INTO v_total, v_rows;

  RETURN jsonb_build_object('total', v_total, 'rows', v_rows);
END;
$$;

-- Value older, uncosted order items at today's product cost. Explicit,
-- audited and labelled 'backfill_current_cost' in every report.
CREATE OR REPLACE FUNCTION public.admin_backfill_order_costs(p_from timestamptz DEFAULT NULL, p_to timestamptz DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  PERFORM admin_require('finance.write');
  INSERT INTO order_item_costs (order_item_id, order_id, unit_cost, source, recorded_by)
  SELECT oi.id, oi.order_id, pc.unit_cost, 'backfill_current_cost', auth.uid()
  FROM order_items oi
  JOIN orders o ON o.id = oi.order_id
  JOIN product_costs pc ON pc.product_id = oi.product_id
  WHERE NOT EXISTS (SELECT 1 FROM order_item_costs c WHERE c.order_item_id = oi.id)
    AND (p_from IS NULL OR o.placed_at >= p_from)
    AND (p_to IS NULL OR o.placed_at < p_to);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  PERFORM admin_audit('finance.costs_backfilled', 'order_item_costs', NULL, NULL,
    jsonb_build_object('items', v_count), jsonb_build_object('from', p_from, 'to', p_to,
      'assumption', 'Items valued at the product cost on the backfill date'));
  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Function privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.sync_product_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.capture_order_item_cost() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.log_inventory_movement() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.admin_save_product(jsonb)', 'public.admin_bulk_update_products(text[], text, jsonb)',
    'public.admin_delete_products(text[])',
    'public.admin_adjust_inventory(text, text, text, integer, text, text)',
    'public.admin_bulk_adjust_inventory(jsonb, text, text)',
    'public.admin_set_low_stock_threshold(text, text, integer)',
    'public.admin_inventory_overview(text, text, text, integer, integer)',
    'public.admin_product_list(text, text, text, text, text, integer, integer)',
    'public.admin_backfill_order_costs(timestamptz, timestamptz)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;
