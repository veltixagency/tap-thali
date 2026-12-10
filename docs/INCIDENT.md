# Kuch galat ho jaaye to (incident steps)

Shaant raho, ek-ek step karo, aur har step ka time note karo.

## 1. Key leak ho gayi (service_role, Turnstile secret, VAPID private, DB password)
1. Supabase → Project Settings → API → **Rotate** (JWT secret / API keys). Purani anon key band ho jaati hai.
2. Cloudflare Pages → Settings → Environment variables → nayi `VITE_SUPABASE_ANON_KEY` → **Retry deployment**.
3. `npx supabase secrets set ...` se Edge Function secrets naye karo (TURNSTILE_SECRET_KEY, VAPID_*, PUSH_WEBHOOK_SECRET).
4. Database password badlo (Project Settings → Database) aur GitHub secret `SUPABASE_DB_URL` update karo.
5. Sab owners ko bolo dobara login karein.

## 2. Kisi ne QR ki photo khinch ke bahar se order kiye
1. Owner app → Tables → us table pe **New QR** → naya QR print karke chipkao. Purana turant band.
2. Settings → **Strict mode** ON (staff table khole tabhi order).
3. Us phone ka order popup → **Block phone**.

## 3. Data galat/delete ho gaya
1. Pehle check karo: orders/bills delete ho hi nahi sakte; `audit_log` mein dekho kisne kya badla.
2. Zaroorat ho to backup se restore: `docs/BACKUP.md` (nayi project mein restore, check, phir switch).

## 4. Kisi restaurant ko band karna (payment nahi mila / misuse)
Admin → `/admin` → restaurant → **Suspend** (ya plan date). Customers ko "Ordering is paused" dikhega, data safe rehta hai.

## 5. Owner ka login chori / bhool gaye
`/admin` → **Send password reset**. Agar chori: Supabase → Authentication → Users → us user ko **Sign out all sessions** + reset.

## 6. Owner ko batao
WhatsApp/call pe simple bhasha mein: kya hua, kab, kya data pe asar, humne kya kiya, unko kya karna hai (naya QR lagana / dobara login).
