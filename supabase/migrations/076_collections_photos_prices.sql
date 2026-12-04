-- 076: collection photos from storage, new prices, and collection assignment.
--
-- * The three collections pointed at random stock photos (picsum.photos).
--   They now use the photos uploaded to the product-images bucket.
-- * Owner-set prices: Heavy-Ribbed Cardigan 1,300 EGP, HONEY Extra Wide-Leg
--   Denim 1,200 EGP. create-order re-prices every line from products.price,
--   so checkout charges these amounts.
-- * Each active product joins a collection so the collection panels open real
--   products: cardigan -> Core Essentials, denim -> Street Form.
--
-- Only these rows change; variants, sizes, colors and inventory are untouched.

-- The rows already exist in production (seeded outside migrations); the
-- insert only fills an empty database, and the update sets the photo.
INSERT INTO public.collections (id, name, tagline, description, image)
VALUES
  ('core-essentials', 'CORE ESSENTIALS', 'EVERYDAY PIECES',
   'The foundation of the NERVE closet — heavyweight cotton staples designed to be lived in, worn out, and reached for first.',
   'https://gfmxvvjqlhrnmidutjwx.supabase.co/storage/v1/object/public/product-images/Everyday%20price/everyday%20price.jpg'),
  ('nerve-archive', 'NERVE ARCHIVE', 'LIMITED EDITIONS',
   'Small-batch releases that don''t come back. Numbered pieces for the ones who were there first.',
   'https://gfmxvvjqlhrnmidutjwx.supabase.co/storage/v1/object/public/product-images/Limited%20editions/limited%20edition.jpg'),
  ('street-form', 'STREET FORM', 'BUILT FOR MOVEMENT',
   'Technical fabrics and articulated cuts built for the pace of the city — engineered comfort with a sharp silhouette.',
   'https://gfmxvvjqlhrnmidutjwx.supabase.co/storage/v1/object/public/product-images/built%20for%20movement/built%20for%20movement.jpg')
ON CONFLICT (id) DO UPDATE SET image = EXCLUDED.image, updated_at = now();

UPDATE public.products
SET price = 1300, collection_id = 'core-essentials', updated_at = now()
WHERE id = 'heavy-ribbed-cardigan';

UPDATE public.products
SET price = 1200, collection_id = 'street-form', updated_at = now()
WHERE id = 'honey-wide-leg-denim';
