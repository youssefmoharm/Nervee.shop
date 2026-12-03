-- Add product colors for the new products
-- First for HONEY Extra Wide-Leg Denim: Dark Wash color
INSERT INTO public.product_colors (
  product_id,
  name,
  hex,
  image,
  hover_image,
  sort_order
) VALUES (
  'honey-wide-leg-denim',
  'Dark Wash',
  '#1a1a2e',
  '/products/honey-wide-leg-denim/dark-wash/01-front.jpg',
  '/products/honey-wide-leg-denim/dark-wash/02-back.jpg',
  0
) ON CONFLICT (product_id, name) DO NOTHING;

-- For Heavy-Ribbed Cardigan: Ivory Cream color
INSERT INTO public.product_colors (
  product_id,
  name,
  hex,
  image,
  hover_image,
  sort_order
) VALUES (
  'heavy-ribbed-cardigan',
  'Ivory Cream',
  '#f5f5dc',
  '/products/heavy-ribbed-cardigan/ivory-cream/01-front.jpg',
  '/products/heavy-ribbed-cardigan/ivory-cream/02-side.jpg',
  0
) ON CONFLICT (product_id, name) DO NOTHING;