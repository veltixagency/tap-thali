#!/usr/bin/env bash
# Runs the database tests on a throwaway local PostgreSQL 16 (no Docker needed).
# Usage: npm run db:test:local
# Needs: PostgreSQL 16 server binaries + pgTAP (Ubuntu: apt install postgresql-16 postgresql-16-pgtap).
# On a full Supabase stack prefer:  npx supabase start && npx supabase test db
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-}"
if [ -z "$PGBIN" ]; then
  if [ -x /usr/lib/postgresql/16/bin/initdb ]; then PGBIN=/usr/lib/postgresql/16/bin
  elif command -v brew >/dev/null && [ -x "$(brew --prefix postgresql@16 2>/dev/null)/bin/initdb" ]; then PGBIN="$(brew --prefix postgresql@16)/bin"
  else echo "PostgreSQL 16 not found. Ubuntu: sudo apt install postgresql-16 | Mac: brew install postgresql@16"; exit 1; fi
fi
PORT="${PGPORT_TEST:-54329}"
DATA="$(mktemp -d /tmp/qr-ordering-testdb.XXXXXX)"
LOG="$DATA/server.log"
RUN_AS=""
if [ "$(id -u)" = "0" ]; then
  RUN_AS="runuser -u postgres --"
  chown postgres "$DATA"
fi

cleanup() {
  $RUN_AS "$PGBIN/pg_ctl" -D "$DATA/db" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$DATA"
}
trap cleanup EXIT

$RUN_AS "$PGBIN/initdb" -D "$DATA/db" -U postgres -A trust >/dev/null
$RUN_AS "$PGBIN/pg_ctl" -D "$DATA/db" -o "-p $PORT -k $DATA -c listen_addresses=''" -l "$LOG" -w start >/dev/null

PSQL=("$PGBIN/psql" -h "$DATA" -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q -X)
"${PSQL[@]}" -d postgres -c "create database app"
"${PSQL[@]}" -d app -c "alter database app set search_path to \"\$user\", public, extensions"

echo "→ Supabase shim"
"${PSQL[@]}" -d app -f "$ROOT/scripts/local-db/supabase-shim.sql"

echo "→ Migrations"
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "   $(basename "$f")"
  "${PSQL[@]}" -d app -f "$f"
done

echo "→ Seed"
"${PSQL[@]}" -d app -f "$ROOT/supabase/seed.sql"

echo "→ pgTAP tests"
if ! command -v pg_prove >/dev/null; then
  echo "pg_prove not found. Ubuntu: sudo apt install postgresql-16-pgtap libtap-parser-sourcehandler-pgtap-perl"
  echo "Mac: see docs/RUN_AND_TEST.md (pgTAP from source + cpanm TAP::Parser::SourceHandler::pgTAP)"
  exit 1
fi
pg_prove -h "$DATA" -p "$PORT" -U postgres -d app --ext .sql "$ROOT"/supabase/tests/
