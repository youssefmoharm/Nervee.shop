-- Checks for 087: shoppers cannot mark their own reviews verified or inflate
-- helpful counts, avatars only take small images, and the chat context only
-- answers for the caller's own confirmed email. One transaction, rolled back.
\set ON_ERROR_STOP 1
BEGIN;

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('d0000000-0000-0000-0000-00000000000d', 'rev-a@example.test', now()),
  ('e0000000-0000-0000-0000-00000000000e', 'rev-unconfirmed@example.test', NULL);
INSERT INTO customers (id, email, first_name, last_name)
  SELECT id, email, 'T', 'T' FROM auth.users WHERE email LIKE 'rev-%@example.test'
  ON CONFLICT (id) DO NOTHING;
INSERT INTO products (id, slug, name, category, price, description, material, care)
  VALUES ('rev-p1', 'rev-p1', 'Review Tee', 'T-Shirts', 500, 'd', 'm', '[]');

DO $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    '{"sub":"d0000000-0000-0000-0000-00000000000d","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;

  BEGIN
    INSERT INTO product_reviews (product_id, customer_id, rating, title, comment, verified)
      VALUES ('rev-p1', 'd0000000-0000-0000-0000-00000000000d', 5, 't', 'c', true);
    RAISE EXCEPTION 'FAIL: a shopper inserted a verified review';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  INSERT INTO product_reviews (product_id, customer_id, rating, title, comment, photos)
    VALUES ('rev-p1', 'd0000000-0000-0000-0000-00000000000d', 5, 'Great', 'Nice fit', '{}');
  UPDATE product_reviews SET rating = 4, comment = 'ok', title = 'Good'
    WHERE customer_id = 'd0000000-0000-0000-0000-00000000000d';

  BEGIN
    UPDATE product_reviews SET verified = true WHERE customer_id = 'd0000000-0000-0000-0000-00000000000d';
    RAISE EXCEPTION 'FAIL: a shopper marked a review verified';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE product_reviews SET helpful_count = 999 WHERE customer_id = 'd0000000-0000-0000-0000-00000000000d';
    RAISE EXCEPTION 'FAIL: a shopper changed helpful_count';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM get_ai_context('someone-else@example.test');
    RAISE EXCEPTION 'FAIL: chat context for another email';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM get_ai_context('rev-a@example.test');
  RESET ROLE;

  -- Unconfirmed account cannot read context for its (unverified) email.
  PERFORM set_config('request.jwt.claims',
    '{"sub":"e0000000-0000-0000-0000-00000000000e","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM get_ai_context('rev-unconfirmed@example.test');
    RAISE EXCEPTION 'FAIL: chat context for an unconfirmed email';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  IF has_table_privilege('anon', 'public.product_reviews', 'INSERT') THEN
    RAISE EXCEPTION 'FAIL: anon can insert reviews';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'avatars'
                 AND file_size_limit = 2097152
                 AND allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']) THEN
    RAISE EXCEPTION 'FAIL: avatars bucket is not limited to small images';
  END IF;
END $$;

ROLLBACK;
