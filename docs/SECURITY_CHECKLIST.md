# Security checklist

Step 5 mein AI har item ko PASS (proof ke saath) ya FIX karega. Aap bhi tick karo.

## Database (Supabase)
- [ ] RLS enabled on every table (no exceptions)
- [ ] No direct table grants to `anon` / `authenticated` beyond policies
- [ ] Customers can only call `customer_*` RPCs; owners `owner_*`; admins admin functions
- [ ] Every SECURITY DEFINER function has `SET search_path = ''` and checks caller + restaurant
- [ ] Prices, totals, tax, discounts computed only in SQL from snapshots
- [ ] CHECK constraints: prices ≥ 0, qty 1–20, text length limits, status enums
- [ ] One open session per table (partial unique index)
- [ ] Unique `idempotency_key` on orders
- [ ] Rate limits in SQL: 1 pending order per device, 5 orders / 10 min / device
- [ ] Orders, payments, audit_log never hard-deleted
- [ ] `supabase db lint` + Security Advisor: zero security warnings

## Auth
- [ ] Public email signup disabled
- [ ] Owners created only by platform admin (Edge Function)
- [ ] Forced password change on first login; min length 10
- [ ] Anonymous sign-in protected by Turnstile captcha
- [ ] Auth rate limits reviewed; owner session timeout
- [ ] Owner A cannot see or change restaurant B (tested)

## Secrets
- [ ] `service_role` key only in Edge Functions / CI secrets
- [ ] Turnstile secret only in Supabase
- [ ] `.env` gitignored; `.env.example` has empty values
- [ ] gitleaks on full history: nothing found
- [ ] `dist/` grep for secrets: nothing found

## Frontend
- [ ] No `dangerouslySetInnerHTML`; user text shown as plain text
- [ ] zod validation on every form
- [ ] Errors never show SQL / stack traces
- [ ] CSV export escapes `= + - @`
- [ ] `public/_headers`: CSP, X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, HSTS

## Edge Functions & Storage
- [ ] CORS limited to our domain
- [ ] Admin check on every admin call; zod on input
- [ ] Storage: images only, size limit, owner writes only own folder

## Fraud protection
- [ ] Owner must accept every round
- [ ] Strict mode blocks orders on closed tables
- [ ] Old / regenerated QR token rejected
- [ ] Closed session cannot order
- [ ] Location signal shown to owner (never blocks)
- [ ] Block device works
- [ ] Only owner can mark payment done; 5-min undo; reopen audited

## Attack tests (scripts/attack-test.ts) — sab BLOCKED hone chahiye
- [ ] IDOR on order / session / item / discount IDs
- [ ] RPC with another restaurant's IDs
- [ ] SQL injection strings
- [ ] XSS payloads in every text field
- [ ] Brute-force login
- [ ] Replay idempotency key
- [ ] Mass anonymous sign-ups
- [ ] Non-image / too-big upload
- [ ] Admin function called by owner
- [ ] Tampered price
- [ ] Order after session close

## Offline safety
- [ ] Owner outbox replays in order; repeated client_action_id applied once
- [ ] Nothing shows "done" before the server confirmed it
- [ ] Customer retry after reconnect never creates a second order
- [ ] Cached data on the phone holds no secrets (only menu + own bill)

## Data safety
- [ ] Nightly encrypted backup runs in GitHub Actions
- [ ] Restore tested once (row counts match)
- [ ] `docs/INCIDENT.md` written

Note: koi app 100% hacker-proof nahi hota. Ye checklist common attacks band karti hai aur kuch galat ho to nuksaan kam rakhti hai.

## Step 3 additions (live ordering)

- [x] Realtime uses PRIVATE channels; `app_private.can_listen()` + RLS on `realtime.messages` decide who may join (pgTAP 05). Pings carry no names, notes or prices.
- [x] Dashboard: Realtime → Settings → "Allow public access" = OFF (do in step 5 deploy).
- [x] Customer client uses its own storage key (`to-customer-auth`), separate from owner login.
- [x] Push notification text has table number and item count only — no customer data on lock screens.
- [x] `push-new-order` accepts only calls with the `x-webhook-secret` header (constant-time compare); VAPID private key is a Supabase secret.
- [x] Anonymous sign-in limit 100/hour/IP (shared restaurant Wi-Fi) + Turnstile captcha.

## Step 5 audit — status

| Item | Status | Proof |
| --- | --- | --- |
| RLS on every table, no extra grants | PASS | pgTAP 01 + 08 ("advisor: …" tests) |
| Security-Advisor equivalents (search_path, views, extensions, auth.users exposure) | PASS | pgTAP 08 |
| Who-can-call-what table | PASS | docs/SECURITY.md |
| npm audit high/critical = 0, exact versions | PASS | `npm audit --audit-level=high`, `.npmrc save-exact`, no `^` in package.json |
| No secrets in build or git history | PASS | `npm run check:secrets`, `scripts/check-git-history.sh`, gitleaks job in CI |
| Security headers + CSP + SPA redirects | PASS | `public/_headers`, `public/_redirects`, `scripts/write-headers.mjs` |
| No public email signup | PASS | migration 0011 trigger, pgTAP 08, attack row "Public email self-signup" |
| Password ≥10 letters+digits, forced change, 12 h idle logout | PASS | config.jsonc, Vitest auth, Playwright login |
| Captcha on anonymous sign-in, auth rate limits | MANUAL | docs/DEPLOY.md step 2.4–2.5 (dashboard setting) |
| Edge Functions: CORS allowlist, admin/owner checks, zod, no secrets in replies | PASS | `_shared/logic.test.ts`, `_shared/push.test.ts`, code review |
| Storage: images only, 300 KB, own folder only | PASS | pgTAP 04, attack rows 30–31 |
| Attack script: every attack blocked | PASS | `bash scripts/attack-test.sh` (32/32 + 2 config) |
| Backup + tested restore | PASS | `.github/workflows/backup.yml`, `scripts/backup-restore-test.sh` |
| Realtime public access OFF | MANUAL | docs/DEPLOY.md step 2.6 |
