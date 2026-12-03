-- First, we need to drop or modify the size constraint if it still exists
-- The constraint might have been removed already, but let's be safe
ALTER TABLE IF EXISTS public.product_inventory 
DROP CONSTRAINT IF EXISTS valid_size;

-- Now we can add numeric sizes

-- Add HONEY Extra Wide-Leg Denim product
INSERT INTO public.products (
  id,
  slug,
  name,
  category,
  price,
  currency,
  badge,
  description,
  material,
  care,
  is_best_seller,
  is_active,
  created_at
) VALUES (
  'honey-wide-leg-denim',
  'honey-wide-leg-denim',
  'HONEY Extra Wide-Leg Denim',
  'Denim',
  2850,
  'EGP',
  'NEW',
  'Dark-wash, Unisex, 100% cotton denim cut in an exaggerated wide-leg fit. Elevated with a custom melting honey-drip patch detail on the back pocket and contrast stitching for an effortless streetwear staple.',
  '100% Cotton',
  '[
    "Machine wash cold with similar colors",
    "Do not bleach", 
    "Tumble dry low",
    "Iron on reverse if needed",
    "Do not dry clean"
  ]'::jsonb,
  false,
  true,
  NOW()
) ON CONFLICT (id) DO NOTHING;

-- Add Heavy-Ribbed Cardigan product
INSERT INTO public.products (
  id,
  slug,
  name,
  category,
  price,
  currency,
  badge,
  description,
  material,
  care,
  is_best_seller,
  is_active,
  created_at
) VALUES (
  'heavy-ribbed-cardigan',
  'heavy-ribbed-cardigan',
  'Heavy-Ribbed Cardigan',
  'Hoodies',
  2450,
  'EGP',
  'NEW',
  'Heavy-ribbed unisex cardigan in Ivory Cream featuring a signature button high neck and relaxed drop-shoulder fit. Crafted from a soft-finish cotton / acrylic blend designed to resist pilling and hold its shape.',
  '60% Cotton, 40% Acrylic',
  '[
    "Machine wash cold, gentle cycle",
    "Do not bleach",
    "Lay flat to dry",
    "Do not iron ribbed texture",
    "Do not dry clean"
  ]'::jsonb,
  true,
  true,
  NOW()
) ON CONFLICT (id) DO NOTHING;

-- Now add product inventory (sizes) for each product
-- For HONEY Extra Wide-Leg Denim: sizes 30, 32, 34, 36, 38
INSERT INTO public.product_inventory (product_id, size, in_stock, stock_quantity, created_at)
SELECT 
  'honey-wide-leg-denim' as product_id,
  size,
  true as in_stock,
  10 as stock_quantity,
  NOW() as created_at
FROM (VALUES ('30'), ('32'), ('34'), ('36'), ('38')) AS sizes(size)
ON CONFLICT (product_id, size) DO NOTHING;

-- For Heavy-Ribbed Cardigan: sizes S, M, L
INSERT INTO public.product_inventory (product_id, size, in_stock, stock_quantity, created_at)
SELECT 
  'heavy-ribbed-cardigan' as product_id,
  size,
  true as in_stock,
  10 as stock_quantity,
  NOW() as created_at
FROM (VALUES ('S'), ('M'), ('L')) AS sizes(size)
ON CONFLICT (product_id, size) DO NOTHING;