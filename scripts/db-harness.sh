#!/usr/bin/env bash
# Apply every Supabase migration to a throwaway PostgreSQL database, then run
# the SQL tests in supabase/tests/database. Proves the migration chain applies
# cleanly in order on an empty database (no Docker / Supabase CLI needed).
#
#   PGHOST=localhost PGPORT=5432 PGUSER=postgres scripts/db-harness.sh
#
# Requires psql and a PostgreSQL 15+ server where the caller may CREATE
# DATABASE / ROLE. pg_cron and pg_net are not needed: supabase_stubs.sql
# provides inert stand-ins (CI installs empty extension control files).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB="${HARNESS_DB:-nervee_harness}"
psql -d postgres -v ON_ERROR_STOP=1 -qX -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
run() { psql -d "$DB" -v ON_ERROR_STOP=1 -q -X "$@"; }
run -f "$ROOT/supabase/tests/harness/supabase_stubs.sql" >/dev/null
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "migrate: $(basename "$f")"
  run -1 -f "$f" >/dev/null
done
if [ "${SKIP_SQL_TESTS:-}" != "1" ]; then
  fail=0
  for f in "$ROOT"/supabase/tests/database/*.sql; do
    if run -f "$f" >/tmp/harness-test.log 2>&1; then echo "PASS $(basename "$f")"; else echo "FAIL $(basename "$f")"; tail -15 /tmp/harness-test.log; fail=1; fi
  done
  exit $fail
fi
