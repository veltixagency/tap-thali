#!/usr/bin/env bash
# Builds a throwaway PostgreSQL with every migration + seed, then runs the attacker script.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PORT="${PGPORT_TEST:-54332}"
DATA="$(mktemp -d /tmp/qr-attack.XXXXXX)"
RUN_AS=""
if [ "$(id -u)" = "0" ]; then RUN_AS="runuser -u postgres --"; chown postgres "$DATA"; fi
cleanup() { $RUN_AS "$PGBIN/pg_ctl" -D "$DATA/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DATA"; }
trap cleanup EXIT
$RUN_AS "$PGBIN/initdb" -D "$DATA/db" -U postgres -A trust >/dev/null
$RUN_AS "$PGBIN/pg_ctl" -D "$DATA/db" -o "-p $PORT -k $DATA -c listen_addresses=''" -l "$DATA/log" -w start >/dev/null
PSQL=(psql -h "$DATA" -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q -X)
"${PSQL[@]}" -d postgres -c "create database app"
"${PSQL[@]}" -d app -c "alter database app set search_path to \"\$user\", public, extensions"
"${PSQL[@]}" -d app -f "$ROOT/scripts/local-db/supabase-shim.sql" >/dev/null 2>&1
for f in "$ROOT"/supabase/migrations/*.sql; do "${PSQL[@]}" -d app -f "$f" >/dev/null; done
"${PSQL[@]}" -d app -f "$ROOT/supabase/seed.sql" >/dev/null
PGHOST="$DATA" PGPORT="$PORT" node "$ROOT/scripts/attack-test.mjs"
