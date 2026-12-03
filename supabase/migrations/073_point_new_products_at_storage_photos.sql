-- 070 pointed the two new products at /products/... files that were never
-- added to the site, so their pictures showed the home page. The owner
-- uploaded the photos to the public product-images bucket; point the
-- product colours at them. Idempotent: production already has these values.
UPDATE public.product_colors
SET image = 'https://gfmxvvjqlhrnmidutjwx.supabase.co/storage/v1/object/public/product-images/honey-wide-leg-denim/size%2032/01-front.jpeg',
    hover_image = 'https://gfmxvvjqlhrnmidutjwx.supabase.co/storage/v1/object/public/product-images/honey-wide-leg-denim/size%2032/02-back.jpeg'
WHERE product_id = 'honey-wide-leg-denim' AND name = 'Dark Wash';

UPDATE public.product_colors
SET image = 'https://gfmxvvjqlhrnmidutjwx.supabase.co/storage/v1/object/public/product-images/heavy-ribbed-cardigan/meduim/01-front.jpeg',
    hover_image = 'https://gfmxvvjqlhrnmidutjwx.supabase.co/storage/v1/object/public/product-images/heavy-ribbed-cardigan/meduim/02-back.jpeg'
WHERE product_id = 'heavy-ribbed-cardigan' AND name = 'Ivory Cream';
