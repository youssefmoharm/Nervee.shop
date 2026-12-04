-- Migration 076: the two products on sale carry the owner's prices and belong
-- to a collection, and every collection photo comes from the storage bucket.
DO $$
DECLARE
  v_price numeric;
  v_collection text;
BEGIN
  SELECT price, collection_id INTO v_price, v_collection
  FROM public.products WHERE id = 'heavy-ribbed-cardigan';
  IF v_price IS DISTINCT FROM 1300 OR v_collection IS DISTINCT FROM 'core-essentials' THEN
    RAISE EXCEPTION 'cardigan: expected 1300 in core-essentials, got % in %', v_price, v_collection;
  END IF;

  SELECT price, collection_id INTO v_price, v_collection
  FROM public.products WHERE id = 'honey-wide-leg-denim';
  IF v_price IS DISTINCT FROM 1200 OR v_collection IS DISTINCT FROM 'street-form' THEN
    RAISE EXCEPTION 'denim: expected 1200 in street-form, got % in %', v_price, v_collection;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.collections
    WHERE image NOT LIKE 'https://gfmxvvjqlhrnmidutjwx.supabase.co/storage/v1/object/public/product-images/%'
  ) THEN
    RAISE EXCEPTION 'a collection photo is not from the product-images bucket';
  END IF;

  RAISE NOTICE 'collections_and_prices: PASS';
END $$;
