-- Per-size product photos.
--
-- The owner keeps product photos in the public product-images bucket, one
-- folder per product and one sub-folder per size, for example:
--   honey-wide-leg-denim/size 30/01-front.jpg
--   heavy-ribbed-cardigan/small/02-back.jpeg
-- Files placed directly in the product folder (or in a shared/common/all
-- folder) apply to every size.
--
-- Storage folders are the single source of truth, so no image table is
-- added (it would drift every time a photo is uploaded). The storefront
-- needs the file list in ONE request; the Storage list API is not
-- recursive (1 + one call per size folder), so this read-only function
-- returns the product's image paths instead.
--
-- SECURITY INVOKER: callers only see what the existing
-- "Public read product-images" policy on storage.objects already lets them
-- list through the Storage API. Nothing new is exposed.

CREATE OR REPLACE FUNCTION public.get_product_images(p_product_id text)
RETURNS TABLE (path text, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT o.name AS path, coalesce(o.updated_at, o.created_at) AS updated_at
  FROM storage.objects AS o
  WHERE o.bucket_id = 'product-images'
    AND p_product_id ~ '^[A-Za-z0-9_-]+$'
    AND o.name LIKE p_product_id || '/%'
    AND o.name ~* '\.(jpe?g|png|webp|avif)$'
  ORDER BY o.name
  LIMIT 500;
$$;

COMMENT ON FUNCTION public.get_product_images(text) IS
  'Image files under product-images/<product_id>/ (per-size sub-folders). Read-only, security invoker.';

REVOKE ALL ON FUNCTION public.get_product_images(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_product_images(text) TO anon, authenticated, service_role;
