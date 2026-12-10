#!/usr/bin/env bash
# Proves a backup can be restored: builds a local DB (migrations + seed + a full
# dinner), dumps + encrypts it exactly like .github/workflows/backup.yml, decrypts,
# restores into a FRESH database and compares the row count of every table.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-}"
if [ -z "$PGBIN" ]; then
  if [ -x /usr/lib/postgresql/16/bin/initdb ]; then PGBIN=/usr/lib/postgresql/16/bin
  elif command -v brew >/dev/null && [ -x "$(brew --prefix postgresql@16 2>/dev/null)/bin/initdb" ]; then PGBIN="$(brew --prefix postgresql@16)/bin"
  else echo "PostgreSQL 16 not found. Ubuntu: sudo apt install postgresql-16 | Mac: brew install postgresql@16"; exit 1; fi
fi
PORT="${PGPORT_TEST:-54331}"
DATA="$(mktemp -d /tmp/qr-backup-test.XXXXXX)"
RUN_AS=""
if [ "$(id -u)" = "0" ]; then RUN_AS="runuser -u postgres --"; chown postgres "$DATA"; fi
cleanup() { $RUN_AS "$PGBIN/pg_ctl" -D "$DATA/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DATA"; }
trap cleanup EXIT
$RUN_AS "$PGBIN/initdb" -D "$DATA/db" -U postgres -A trust >/dev/null
$RUN_AS "$PGBIN/pg_ctl" -D "$DATA/db" -o "-p $PORT -k $DATA -c listen_addresses=''" -l "$DATA/log" -w start >/dev/null
PSQL=("$PGBIN/psql" -h "$DATA" -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q -X)

make_db() {
  "${PSQL[@]}" -d postgres -c "create database $1"
  "${PSQL[@]}" -d "$1" -c "alter database $1 set search_path to \"\$user\", public, extensions"
  "${PSQL[@]}" -d "$1" -f "$ROOT/scripts/local-db/supabase-shim.sql" >/dev/null
}
echo "→ source database with data"
make_db src
for f in "$ROOT"/supabase/migrations/*.sql; do "${PSQL[@]}" -d src -f "$f" >/dev/null; done
"${PSQL[@]}" -d src -f "$ROOT/supabase/seed.sql" >/dev/null
"${PSQL[@]}" -d src >/dev/null <<'SQL'
insert into auth.users (id, is_anonymous, aud, role) values ('c0000000-0000-4000-a000-0000000000b1', true, 'authenticated', 'authenticated');
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-a000-0000000000b1","role":"authenticated"}', false);
set role authenticated;
select public.customer_place_order('demo-spice-garden-table-01', '[{"item_id":"30000000-0000-4000-a000-000000000005","qty":2}]', 'backup-test-key-1');
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated"}', false);
set role authenticated;
select public.owner_decide_order((select id from public.orders limit 1), 'accept');
select public.owner_add_discount((select id from public.table_sessions limit 1), 'flat', 20, 'Backup test');
select public.owner_mark_paid((select id from public.table_sessions limit 1), '[{"method":"cash","amount":651}]');
reset role;
SQL

echo "→ dump + encrypt (same commands as the nightly workflow)"
"$PGBIN/pg_dump" -h "$DATA" -p "$PORT" -U postgres --format=custom --no-owner --no-privileges \
  --schema=public --schema=auth --file="$DATA/db.dump" src
PASS="local-test-passphrase-$(date +%s)"
gpg --batch --yes --pinentry-mode loopback --passphrase "$PASS" --symmetric --cipher-algo AES256 \
  --output "$DATA/backup.dump.gpg" "$DATA/db.dump"
rm "$DATA/db.dump"

echo "→ decrypt + restore into a fresh database (docs/BACKUP.md steps)"
gpg --batch --yes --pinentry-mode loopback --passphrase "$PASS" --decrypt --output "$DATA/restored.dump" "$DATA/backup.dump.gpg" 2>/dev/null
# Same as restoring into a NEW Supabase project: tables come from the migrations,
# rows come from the backup (data only, triggers off so the audit log is not doubled).
make_db dst
for f in "$ROOT"/supabase/migrations/*.sql; do "${PSQL[@]}" -d dst -f "$f" >/dev/null; done
"$PGBIN/pg_restore" -h "$DATA" -p "$PORT" -U postgres -d dst --data-only --disable-triggers \
  --table=users --table=identities --schema=auth --exit-on-error "$DATA/restored.dump"
"$PGBIN/pg_restore" -h "$DATA" -p "$PORT" -U postgres -d dst --data-only --disable-triggers \
  --schema=public --exit-on-error "$DATA/restored.dump"
# identity columns (audit_log.id) continue after the restored rows
"${PSQL[@]}" -d dst -c "select setval(pg_get_serial_sequence('public.audit_log','id'), coalesce(max(id),1)) from public.audit_log" >/dev/null

echo "→ compare row counts"
count() {
  "${PSQL[@]}" -d "$1" -At -c "select string_agg(format('%s.%s=%s', schemaname, relname, n), ' ' order by schemaname, relname)
    from (select n.nspname as schemaname, c.relname,
                 (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::int as n
            from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where c.relkind = 'r' and (n.nspname = 'public' or (n.nspname = 'auth' and c.relname in ('users','identities')))) x"
}
A="$(count src)"; B="$(count dst)"
echo "$A" | tr ' ' '\n' | grep -E "orders=|payments=|table_sessions=|order_items=|audit_log=|users=" | sed 's/^/   /'
if [ "$A" != "$B" ]; then echo "✗ row counts differ"; diff <(echo "$A" | tr ' ' '\n') <(echo "$B" | tr ' ' '\n'); exit 1; fi
echo "✓ Backup restored: every table has the same number of rows ($(echo "$A" | wc -w) tables)"
