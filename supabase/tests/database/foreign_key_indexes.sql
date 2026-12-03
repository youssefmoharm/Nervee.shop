-- Migration 072: every foreign key in public has an index on its columns,
-- and no table keeps two identical indexes. Same rules as the Supabase
-- advisors unindexed_foreign_keys and duplicate_index, so a new migration
-- that adds a foreign key without an index fails here first.
\set ON_ERROR_STOP 1
BEGIN;

DO $$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(format('%s.%s', fk.conrelid::regclass, fk.conname), ', ' ORDER BY 1)
  INTO v_bad
  FROM pg_constraint fk
  JOIN pg_class cl ON cl.oid = fk.conrelid
  WHERE fk.contype = 'f'
    AND cl.relnamespace = 'public'::regnamespace
    AND NOT EXISTS (
      SELECT 1 FROM pg_index i
      WHERE i.indrelid = fk.conrelid
        AND i.indisvalid
        AND (string_to_array(i.indkey::text, ' ')::smallint[])[1:array_length(fk.conkey, 1)] = fk.conkey
    );
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: foreign keys without an index: %', v_bad;
  END IF;

  SELECT string_agg(dup, '; ') INTO v_bad
  FROM (
    SELECT format('%s {%s}', pi.tablename, string_agg(pi.indexname, ', ' ORDER BY pi.indexname)) AS dup
    FROM pg_indexes pi
    WHERE pi.schemaname = 'public'
    GROUP BY pi.tablename, replace(pi.indexdef, pi.indexname, '')
    HAVING count(*) > 1
  ) d;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: identical indexes: %', v_bad;
  END IF;
END $$;

ROLLBACK;
\echo 'foreign_key_indexes: OK'
