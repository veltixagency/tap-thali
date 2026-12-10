# Table Order — QR ordering for restaurants

**Shuru karo:** [`docs/RUN_AND_TEST.md`](docs/RUN_AND_TEST.md) (chalana + test) · [`docs/DEPLOY.md`](docs/DEPLOY.md) (free live) · [`docs/OWNER_GUIDE.md`](docs/OWNER_GUIDE.md) (owner ke liye)

Customer table pe QR scan karta hai, bina signup ke order karta hai, owner verify karke accept karta hai, payment owner confirm karta hai. Pura design: [`docs/BLUEPRINT.md`](docs/BLUEPRINT.md). Rules for AI/dev: [`CLAUDE.md`](CLAUDE.md).

## Build status

| Phase | Kya | Status |
| --- | --- | --- |
| 1 | Foundation: database, security, RPC functions, admin Edge Function, tests, CI | ✅ Done |
| 2 | Design system + owner/admin app | ✅ Done |
| 3 | Customer ordering + live owner popup + offline system | ✅ Done |
| 4 | Bill, payment, history, analytics, backup | ✅ Done |
| 5 | Security audit, polish, deploy guide, handover docs | ✅ Done (live deploy: aap karoge, docs/DEPLOY.md) |

## Folder structure

```
qr-ordering/
├── CLAUDE.md                     rules every AI session follows
├── docs/                         blueprint, security checklist, error codes
├── prompts/                      the 5 build prompts + helper prompts
├── src/
│   ├── owner/                    owner app: login, menu, tables & QR print, settings, staff
│   ├── admin/                    platform admin: restaurants, suspend, plan date
│   ├── customer/                 customer menu, cart, order status (no signup)
│   ├── sw/                       service worker: offline app shell + Web Push
│   ├── ui/                       design system (Figma Food-kit theme, see docs/DESIGN.md) — /dev/ui in dev
│   ├── dev/                      component gallery, dev only
│   ├── lib/                      supabase client, env guard, strings
│   └── App.tsx                   routes: /t/:qrToken, /owner, /admin
├── supabase/
│   ├── config.jsonc              local Supabase settings (anonymous sign-in on, passwords ≥10)
│   ├── migrations/               0001 tables → 0002 RLS → 0003 helpers → 0004 customer → 0005 owner/admin → 0006 grants → 0007 staff/storage → 0008 live + offline → 0009 web push → 0010 billing/analytics → 0011 security
│   ├── functions/                Edge Functions: admin-create-owner, owner-create-staff, push-new-order (+ _shared)
│   ├── tests/                    pgTAP database tests (240 checks)
│   └── seed.sql                  2 demo restaurants (local only)
├── scripts/
│   ├── test-db-local.sh          DB tests on plain PostgreSQL (no Docker)
│   ├── check-no-secrets.sh       fails if a secret is in the build
│   ├── lighthouse/run.sh         mobile Lighthouse score of the customer menu
│   ├── attack-test.sh            32 attacker tests against a real PostgreSQL
│   ├── backup-restore-test.sh    backup → encrypt → restore → compare
│   ├── check-git-history.sh      secrets in git history
│   └── local-db/supabase-shim.sql
└── .github/workflows/ci.yml      lint, types, tests, build, secret scan, pgTAP, Deno check
```

## Run it on your laptop

**Once:** install Node.js 22, Git, Docker Desktop. Then:

```bash
npm install
npx supabase start          # starts Postgres, Auth, Studio in Docker (first time takes a few minutes)
npx supabase db reset       # applies migrations + seed.sql
cp .env.example .env        # paste "API URL" and "anon key" printed by supabase start
npm run dev                 # http://localhost:5173
```

Studio (database viewer): http://localhost:54323

## Tests

```bash
npm run check               # lint + types + unit tests + build + secret scan
npx supabase test db        # database security tests (with Supabase running)
npm run db:test:local       # same database tests WITHOUT Docker (Linux, needs postgresql-16 + pgtap)
npx playwright install chromium   # once
PW_CHANNEL=chromium npm run test:e2e   # browser tests on phone (360px) + desktop sizes, with accessibility scan
```

Browser tests use a fake Supabase API (`e2e/mock-supabase.ts`) so they need no Docker; the real
security rules are proven by the database tests. Screenshots land in `e2e/screenshots/`.

## Demo logins (local only, password `DemoPass1234`)

| Email | Role |
| --- | --- |
| admin@demo.test | Platform admin (you) |
| owner@spicegarden.test | Owner, Spice Garden |
| staff@spicegarden.test | Staff, Spice Garden (no discount / payment rights) |
| owner@chaipoint.test | Owner, Chai Point (strict mode on) |

Demo QR links: `/t/demo-spice-garden-table-01` … `-06`, `/t/demo-chai-point-table-01` … `-06`.
Real tables always get random 24-character tokens.
