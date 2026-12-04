-- Migration 077: public views are read-only for anon/authenticated, and
-- stock quantities (product_stock_status) are not readable by them.
BEGIN;

DO $$
DECLARE
  v text;
  p text;
  r text;
BEGIN
  FOREACH v IN ARRAY ARRAY['review_authors', 'product_availability', 'product_review_stats', 'product_stock_status'] LOOP
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      FOREACH p IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
        IF has_table_privilege(r, 'public.' || v, p) THEN
          RAISE EXCEPTION 'FAIL: % has % on %', r, p, v;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  IF has_table_privilege('anon', 'public.product_stock_status', 'SELECT')
     OR has_table_privilege('authenticated', 'public.product_stock_status', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL: stock quantities are readable by shoppers';
  END IF;

  IF NOT has_table_privilege('anon', 'public.review_authors', 'SELECT')
     OR NOT has_table_privilege('anon', 'public.product_availability', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL: storefront reads were removed';
  END IF;
END $$;

-- The write that used to work: anon renaming a reviewer through the view.
INSERT INTO auth.users (id, email)
  VALUES ('aaaaaaaa-0000-4000-8000-000000000077', 'reviewer-077@example.test');
UPDATE public.customers SET first_name = 'Real'
  WHERE id = 'aaaaaaaa-0000-4000-8000-000000000077';
INSERT INTO public.product_reviews (product_id, customer_id, rating, title)
  SELECT id, 'aaaaaaaa-0000-4000-8000-000000000077', 5, 'Great'
  FROM public.products ORDER BY id LIMIT 1;

SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    UPDATE public.review_authors SET first_name = 'Changed'
      WHERE id = 'aaaaaaaa-0000-4000-8000-000000000077';
    RAISE EXCEPTION 'FAIL: anon updated review_authors';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF (SELECT first_name FROM public.customers
      WHERE id = 'aaaaaaaa-0000-4000-8000-000000000077') <> 'Real' THEN
    RAISE EXCEPTION 'FAIL: reviewer name changed';
  END IF;
  RAISE NOTICE 'public_views: PASS';
END $$;

ROLLBACK;
