# Free deploy — ek-ek click (Supabase + Cloudflare Pages + GitHub)

Total kharcha: ₹0 (free plans). Time: ~1 ghanta pehli baar.
Zaroorat: GitHub account, Supabase account, Cloudflare account, laptop pe Node 22.

## Step 1 — Code GitHub pe
1. github.com → **New repository** → naam `qr-ordering` → **Private** → Create.
2. Laptop pe zip unzip karo, folder mein:
   ```bash
   git remote add origin https://github.com/<aapka-username>/qr-ordering.git
   git push -u origin main
   ```
3. GitHub → Actions tab: **ci** workflow hara (green) hona chahiye.

## Step 2 — Supabase production project
1. supabase.com → **New project** → naam `qr-ordering-prod`, region **Mumbai (ap-south-1)**, strong DB password (save karo).
2. Laptop pe:
   ```bash
   npx supabase login
   npx supabase link --project-ref <project-ref>     # Project Settings → General me milega
   npx supabase db push                                # saari migrations
   ```
   (Seed **mat** chalao — wo sirf demo data hai.)
3. Dashboard → Authentication → **Sign In / Providers**:
   - Allow new users to sign up: **ON** (anonymous customers ke liye zaroori; email signup database block karta hai)
   - Allow anonymous sign-ins: **ON**
   - Confirm email: **ON**
   - Email → Minimum password length **10**, Password requirements **letters and digits**
4. Authentication → **Rate Limits**: anonymous sign-ins **100/hour**, sign-in/sign-ups **30 / 5 min**.
5. Authentication → **Attack Protection** → Captcha **ON** → provider **Cloudflare Turnstile** → secret key (Step 4 se).
6. Realtime → Settings → **Allow public access: OFF**.
7. Advisors → **Security Advisor** → 0 errors hone chahiye (warnings padh lo; humare tests yahi cheezein check karte hain).
8. Edge Functions + secrets:
   ```bash
   npx web-push generate-vapid-keys        # public + private key milegi
   npx supabase secrets set ALLOWED_ORIGINS=https://<aapka-domain> \
       VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:aap@email.com \
       PUSH_WEBHOOK_SECRET=<lamba-random-text> TURNSTILE_SECRET_KEY=<turnstile-secret>
   npx supabase functions deploy admin-create-owner
   npx supabase functions deploy owner-create-staff
   npx supabase functions deploy push-new-order --no-verify-jwt
   ```
9. Database → **Webhooks** → Create: table `orders`, event **Insert**, type **Supabase Edge Function** → `push-new-order`, HTTP header `x-webhook-secret: <PUSH_WEBHOOK_SECRET wala text>`.
10. Platform admin (aap): Authentication → Users → **Add user** → email + password, "Auto confirm" tick. Phir SQL Editor:
    ```sql
    insert into public.platform_admins (user_id) select id from auth.users where email = 'aap@email.com';
    ```

## Step 3 — Cloudflare Pages (website)
1. dash.cloudflare.com → Workers & Pages → **Create** → Pages → **Connect to Git** → repo `qr-ordering`.
2. Framework: None · Build command `npm run build` · Output `dist`.
3. Environment variables (Production):
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (Supabase → API), `VITE_TURNSTILE_SITE_KEY`, `VITE_VAPID_PUBLIC_KEY`, `NODE_VERSION=22`.
   **Kabhi bhi** service_role / secret yahan mat daalo.
4. Save and Deploy → `https://qr-ordering.pages.dev` jaisa URL milega. (Custom domain optional: Custom domains → add.)
5. Supabase → Authentication → URL Configuration → Site URL = yahi URL. Aur `ALLOWED_ORIGINS` secret mein bhi yahi URL.

## Step 4 — Turnstile (bot check)
Cloudflare → Turnstile → **Add widget** → domain = aapka Pages domain → mode **Invisible** → Site key Cloudflare Pages env mein, Secret key Supabase captcha (Step 2.5) mein. Phir Pages → **Retry deployment**.

## Step 5 — Backup
GitHub repo → Settings → Secrets → Actions: `SUPABASE_DB_URL`, `BACKUP_PASSPHRASE` (docs/BACKUP.md). Actions → **backup** → Run workflow → `db-backup` artifact dikhna chahiye.

## Step 6 — Live smoke test (do phone + laptop)
1. `/admin` login → **Add restaurant** → temporary password note karo.
2. Owner login (dusra browser) → naya password → Settings (UPI, tax) → Menu: 3 items → Tables: 2 → Print QR.
3. Phone 1 + Phone 2 (mobile data) se QR scan → order → laptop pe popup + sound → Accept.
4. Phone: Request bill → Pay via UPI button sahi amount dikhaye → laptop: Payment done → phone: "Paid, thank you".
5. Laptop ka Wi-Fi band → Accept dabao → "Waiting to sync" → Wi-Fi on → sync.
6. 10 baar galat password → "Too many attempts" aana chahiye (rate limit).
Result yahan likho: date, kaun se phone, PASS/FAIL.

## Redeploy aur rollback
- Redeploy: `git push` → Cloudflare khud build karta hai. Database change ho to pehle `npx supabase db push`.
- Rollback website: Cloudflare Pages → Deployments → purana deployment → **Rollback**.
- Rollback database: migrations aage-hi badhti hain; galti ho to nayi migration likh ke theek karo. Data kharab ho to `docs/BACKUP.md`.
