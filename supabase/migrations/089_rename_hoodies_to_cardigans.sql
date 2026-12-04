-- Rename the "Hoodies" category to "Cardigans".
--
-- Wording only: the category list in the products CHECK constraint, the
-- admin RPCs that validate or list categories, the product rows filed under
-- it, discount codes scoped to it, and the storefront home-page tile that
-- links to it. Orders, order items and customer data are not touched, and
-- old ?category=Hoodies links are mapped to Cardigans by the storefront.


ALTER TABLE products DROP CONSTRAINT IF EXISTS valid_category;

UPDATE products SET category = 'Cardigans' WHERE category = 'Hoodies';

ALTER TABLE products ADD CONSTRAINT valid_category CHECK (
  category IN ('T-Shirts', 'Cardigans', 'Pants', 'Denim', 'Tops', 'Jackets', 'Caps', 'Accessories')
);

UPDATE discount_codes
   SET categories = array_replace(categories, 'Hoodies', 'Cardigans')
 WHERE 'Hoodies' = ANY (categories);

UPDATE site_content
   SET content = replace(content::text, 'category=Hoodies', 'category=Cardigans')::jsonb
 WHERE content::text LIKE '%category=Hoodies%';

UPDATE site_content_drafts
   SET content = replace(content::text, 'category=Hoodies', 'category=Cardigans')::jsonb
 WHERE content::text LIKE '%category=Hoodies%';

-- admin_save_product, admin_bulk_update_products and admin_global_search
-- each hard-code the category list. Re-create them from their current
-- definitions with only that list changed, so nothing else in them moves.
DO $$
DECLARE
  fn record;
  def text;
BEGIN
  FOR fn IN
    SELECT p.oid
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN ('admin_save_product', 'admin_bulk_update_products', 'admin_global_search')
       AND p.prosrc LIKE '%''Hoodies''%'
  LOOP
    def := pg_get_functiondef(fn.oid);
    EXECUTE replace(def, '''Hoodies''', '''Cardigans''');
  END LOOP;
END;
$$;

