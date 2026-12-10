# Backup aur restore

## Roz raat ka backup (free)
`.github/workflows/backup.yml` har raat **2:00 AM (India)** chalta hai:
1. `pg_dump` se Supabase database (public + auth schema) ka dump
2. `gpg` (AES-256) se passphrase ke saath encrypt
3. GitHub Actions ka **private artifact** banake 30 din tak rakhta hai

### Ek baar setup
GitHub repo → Settings → Secrets and variables → Actions → New repository secret:
| Secret | Kahan se |
| --- | --- |
| `SUPABASE_DB_URL` | Supabase → Project Settings → Database → Connection string → **URI** (Session pooler). Password daal ke paste karo. |
| `BACKUP_PASSPHRASE` | Khud ka lamba sentence (20+ characters). **Kaagaz pe likh ke safe rakho** — iske bina backup nahi khulega. |

Test: GitHub → Actions → **backup** → Run workflow → hara (green) tick + `db-backup` artifact dikhna chahiye.

Free plan note: Supabase free project 7 din kaam na ho to pause ho jaata hai; roz ka backup + roz ke orders usko active rakhte hain.

## Restore (nayi Supabase project mein)
Zaroorat: PostgreSQL 16 client (`pg_restore`, `psql`), `gpg`, Supabase CLI (`npx supabase`).

```bash
# 1. Backup download karo: GitHub → Actions → backup run → Artifacts → db-backup (zip) → unzip
# 2. Decrypt
gpg --decrypt --output db.dump backup-YYYY-MM-DD_HHMM.dump.gpg     # passphrase maangega

# 3. Nayi Supabase project banao, phir tables banao (migrations):
npx supabase link --project-ref <NEW_PROJECT_REF>
npx supabase db push

# 4. Data wapas daalo (pehle logins, phir baaki sab)
export NEW_DB="postgresql://postgres.<ref>:<password>@<host>:5432/postgres"
pg_restore -d "$NEW_DB" --data-only --disable-triggers --schema=auth --table=users --table=identities db.dump
pg_restore -d "$NEW_DB" --data-only --disable-triggers --schema=public db.dump
psql "$NEW_DB" -c "select setval(pg_get_serial_sequence('public.audit_log','id'), coalesce(max(id),1)) from public.audit_log"

# 5. Check: orders aur bills ginti purane jaisi
psql "$NEW_DB" -c "select (select count(*) from public.orders) orders, (select count(*) from public.table_sessions) bills"
```
6. Edge Function secrets aur `.env` (VITE_SUPABASE_URL / ANON_KEY) naye project ke daal ke app dobara deploy karo (docs/DEPLOY.md).
7. Photos (Storage bucket `menu-images`) dump mein nahi hote — Supabase dashboard → Storage se download/upload karo, ya owner dobara photo daale.

## Yeh restore sach mein kaam karta hai — proof
```bash
bash scripts/backup-restore-test.sh
```
Local database banata hai, ek pura dinner daalta hai, **wahi** dump + encrypt commands chalata hai, decrypt karke nayi database mein upar wale step 3–4 se restore karta hai aur har table ki row ginti match karta hai.
