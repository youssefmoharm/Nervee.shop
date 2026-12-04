-- Migration 074: get_product_images lists one product's photos from the
-- public product-images bucket, for anon, and nothing else.
\set ON_ERROR_STOP 1
BEGIN;

INSERT INTO storage.buckets (id, name, public) VALUES ('product-images', 'product-images', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('review-photos-t', 'review-photos-t', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('product-images', 'tee/size 32/01-front.jpeg'),
  ('product-images', 'tee/small/02-back.JPG'),
  ('product-images', 'tee/size 34/.emptyFolderPlaceholder'),
  ('product-images', 'tee/notes.txt'),
  ('product-images', 'tee-2/s/01.jpg'),
  ('review-photos-t', 'tee/s/01.jpg');

SET LOCAL ROLE anon;
DO $$
DECLARE v text[];
BEGIN
  SELECT array_agg(path ORDER BY path) INTO v FROM public.get_product_images('tee');
  IF v IS DISTINCT FROM ARRAY['tee/size 32/01-front.jpeg', 'tee/small/02-back.JPG'] THEN
    RAISE EXCEPTION 'FAIL: get_product_images(tee) returned %', v;
  END IF;
  IF EXISTS (SELECT 1 FROM public.get_product_images('%')) OR
     EXISTS (SELECT 1 FROM public.get_product_images('tee/../x')) THEN
    RAISE EXCEPTION 'FAIL: get_product_images accepted a pattern';
  END IF;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.get_product_images(text)'::regprocedure) THEN
    RAISE EXCEPTION 'FAIL: get_product_images must be SECURITY INVOKER';
  END IF;
END $$;

ROLLBACK;
\echo 'product_images: OK'
