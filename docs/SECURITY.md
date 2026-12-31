# Security (step 5 audit)

Sab rules database ke andar lagte hain (RLS + SECURITY DEFINER functions). App ka code galat bhi ho jaaye, database phir bhi galat kaam nahi karne deta.

## OWASP Top 10 (2021)

| Risk | Hum kaise rokte hain | Kaunsa test saabit karta hai |
| --- | --- | --- |
| A01 Broken access control | RLS on every table; customers only via `customer_*` RPCs; every `owner_*` RPC checks role + restaurant from the login; realtime channels private (`can_listen`) | pgTAP 01, 03, 05, 07, 08; `scripts/attack-test.sh` rows 0–14 |
| A02 Cryptographic failures | HTTPS only (HSTS header); Supabase stores passwords hashed; backups AES-256 encrypted; no secrets in the browser bundle | `npm run check:secrets`, `scripts/check-git-history.sh`, gitleaks in CI |
| A03 Injection | No dynamic SQL; all RPC inputs are parameters + type checks; React renders text (no `dangerouslySetInnerHTML`); CSV cells starting with = + - @ are escaped | attack rows 20–24; Playwright XSS test; Vitest CSV tests |
| A04 Insecure design | Prices/totals only computed in SQL; idempotency keys; one open bill per table (unique index); offline actions applied once (`processed_actions`) | pgTAP 02, 05, 07; Playwright double-tap + offline tests |
| A05 Security misconfiguration | Security headers + CSP (`public/_headers`); grants revoked by default; Security-Advisor checks as tests | pgTAP 08 |
| A06 Vulnerable components | Exact versions (`.npmrc save-exact`), `npm audit --audit-level=high` = 0; 4 moderate only in build-time PWA tooling | `npm audit` |
| A07 Auth failures | No public signup (DB trigger), password ≥ 10 letters+digits, forced password change, 12 h idle logout, Auth rate limits, Turnstile on anonymous sign-in | pgTAP 08, Vitest auth tests, Playwright login tests |
| A08 Data integrity | History tables cannot be deleted (triggers), audit log cannot be edited, nightly encrypted backup + tested restore | pgTAP 01, `scripts/backup-restore-test.sh` |
| A09 Logging & monitoring | `audit_log` for every owner action (who, before, after); Supabase logs; incident steps in `docs/INCIDENT.md` | pgTAP 01/03 audit tests |
| A10 SSRF | No server code fetches user-given URLs (push endpoints must be https and are only stored, sent by web-push library) | pgTAP 06 |

## Who can call what

| RPC | Who | What it checks |
| --- | --- | --- |
| `customer_get_table` | anyone with the QR | valid active token; never returns cost price |
| `customer_place_order` | anonymous phone | token, restaurant live, strict mode, blocked phone, 1 waiting order, 5 per 10 min, items of THIS restaurant, add-on rules, qty 1–20, idempotency key owner; prices from DB |
| `customer_get_my_session`, `customer_request_bill`, `customer_cancel_pending_order` | anonymous phone | only bills this phone ordered in |
| `owner_live_board`, `owner_heartbeat`, `owner_get_session`, `owner_history`, `owner_decide_order`, `owner_block_device`, `owner_set_table_open` | staff of that restaurant | restaurant from the login |
| `owner_mark_item`, `owner_add_discount`, `owner_remove_discount` | owner or staff with discount right | + bill open |
| `owner_mark_paid`, `owner_undo_payment`, `owner_close_unpaid` | owner or staff with payment right | totals must match; 5-minute undo |
| `owner_reopen_bill`, `owner_set_table_count`, `owner_regenerate_qr`, `owner_update_staff`, `owner_remove_staff`, `owner_unblock_device`, `owner_analytics` | owner only | |
| `admin_set_restaurant_status` | platform admin | |
| `customer_repeat_*` | anonymous phone | only its own card, and only after staff confirmed this phone; blocked phone, 6 forms a day, 2 numbers per paid bill; same answer for a new and a known number |
| `owner_repeat_today/confirm/reject/undo/given` | staff of that restaurant | names and codes, never phone numbers; discount worked out in the database |
| other `owner_repeat_*` | owner only | phone numbers only in the message list and the download (audited) |
| `admin_repeat_report` | platform admin | totals, first name, last 3 digits |
| `admin_create_restaurant`, `owner_add_staff_member`, `owner_restaurant_of` | service_role only (Edge Functions) | |

Full permission list: `supabase/migrations/*_grants*.sql`, `0008`, `0009`, `0010`, `0011`.

## Attack test results (`bash scripts/attack-test.sh`)

32 of 32 database attacks BLOCKED (IDOR, other restaurant IDs, customer calling owner/admin RPCs, direct table writes, price tampering, qty 0/999, replayed keys and offline action ids, SQL injection, XSS, long input, closed bill, strict mode, old QR, blocked phone, email self-signup, bad uploads, other restaurant's photo folder).
2 are server settings checked on the live project: login brute force (Auth rate limit) and mass anonymous sign-ups (Turnstile + rate limit).
