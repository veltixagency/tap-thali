# Step 1 of 5 — Foundation, database, security

**Copy everything inside the box below and paste it into a NEW Claude Code session opened in the project folder.**

```text
You are my senior engineer and teacher. We are building a QR table-ordering web app for restaurants. Read CLAUDE.md and docs/BLUEPRINT.md completely before doing anything, and follow CLAUDE.md for the whole session. This is step 1 of 5. Do ONLY step 1.

Build:
1. Scaffold in this folder (keep CLAUDE.md, docs/, prompts/, .gitignore, .env.example): React + Vite + TypeScript (strict) + Tailwind + React Router + zod. Folders: src/customer, src/owner, src/admin, src/lib, src/ui, supabase/migrations, supabase/functions, supabase/tests, e2e, scripts. Add ESLint + Prettier. Create src/lib/strings.ts and src/lib/supabase.ts (reads only VITE_ variables).
2. Supabase local setup with the Supabase CLI (Docker): supabase init, config for anonymous sign-ins enabled and email signup disabled.
3. Migrations for every table in the blueprint's Database design section: restaurant_id on every business table, foreign keys, CHECK constraints (prices >= 0, qty 1-20, text length limits, status enums), partial unique index for one open session per table, unique idempotency_key, soft delete on menu tables, created_at/updated_at triggers, indexes on restaurant_id and status.
4. RLS on every table. Revoke all from anon and authenticated, then add policies: owner/staff read/write only their restaurant; platform admins read all; customers (anonymous users) get NO direct table access.
5. All RPC functions listed in the blueprint, SECURITY DEFINER with SET search_path = '', each checking the caller. Enforce inside SQL: prices from snapshots, strict mode, restaurant active, session status, 1 pending order per device, max 5 orders per device per 10 minutes, qty 1-20, pending expiry 10 minutes, blocked devices, mark-paid + close session + free table in ONE transaction, 5-minute undo window, audit_log on every owner action. Grant EXECUTE only to the right role.
6. Edge Function admin-create-owner: only a platform admin can call it; it uses the service role key to create the owner user with must_change_password = true.
7. Seed: TWO demo restaurants (to test isolation), 6 tables each, 3 categories, 10 items with add-on groups, one owner per restaurant, one platform admin. Print the demo logins.
8. Tests:
   - pgTAP (supabase test db) proving: anon cannot select/insert any table directly; customer cannot read another session; client-sent price is ignored; duplicate idempotency_key creates no second order; closed session cannot order; strict mode blocks orders on a closed table; 6th order inside 10 minutes is refused; blocked device is refused; owner of restaurant A cannot read or change restaurant B; staff without can_discount cannot discount; mark paid is atomic.
   - Vitest set up with one sample test.
9. GitHub Actions CI (.github/workflows/ci.yml): install, lint, type-check, Vitest, start Supabase and run pgTAP on every push.

Run everything, fix until ALL tests pass, then give the report table from CLAUDE.md, the demo logins, and explain to me simply what each migration and function does and which commands I should run.
```

## Aap khud check karo (manual)

- [ ] `npx supabase start` chal gaya, Studio (http://localhost:54323) mein dono restaurants dikh rahe hain
- [ ] `npx supabase test db` → saare tests PASS
- [ ] Report mein ek bhi FAIL nahi
- [ ] GitHub pe push kiya, Actions tab mein CI green
- [ ] `git commit -m "step 1: foundation"`
