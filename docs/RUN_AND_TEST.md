# App chalana aur test karna (step by step)

## A. Ek baar ki tayyari (laptop)
1. **Node.js 22** install karo (nodejs.org) → terminal mein `node -v` → v22.x
2. Zip unzip karo → terminal us folder mein: `cd qr-ordering`
3. `npm ci`  (saare packages, exact versions)
4. Browser tests ke liye: `npx playwright install chromium`
5. Database tests ke liye (Ubuntu/WSL): `sudo apt install postgresql-16 postgresql-16-pgtap libtap-parser-sourcehandler-pgtap-perl gnupg`
   (Mac: `brew install postgresql@16 pgtap` aur `PGBIN=$(brew --prefix postgresql@16)/bin` set karo)

## B. App ko apne laptop pe chalana (demo data ke saath)
Option 1 — **Supabase local** (Docker Desktop chahiye, sabse asli):
```bash
npx supabase start            # local database + auth + realtime; seed.sql se demo data
cp .env.example .env          # VITE_SUPABASE_URL=http://127.0.0.1:54321 aur ANON key (supabase start ne print ki)
                              # VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA  (test key, hamesha pass)
npm run dev                   # http://localhost:5173
```
Option 2 — **Free Supabase cloud project** (Docker nahi hai to): docs/DEPLOY.md Step 2 karo, phir `npx supabase db push` aur SQL Editor mein `supabase/seed.sql` chalao (sirf test project mein!). `.env` mein us project ka URL + anon key.

Demo logins (password `DemoPass1234`):
| Kaun | Email | Kahan |
| --- | --- | --- |
| Platform admin (aap) | admin@demo.test | http://localhost:5173/admin |
| Owner, Spice Garden | owner@spicegarden.test | http://localhost:5173/login |
| Waiter (no money rights) | staff@spicegarden.test | /login |
| Owner, Chai Point (strict mode) | owner@chaipoint.test | /login |

Customer: http://localhost:5173/t/demo-spice-garden-table-01 (table 1…6). Phone pe test: laptop ka IP use karo, jaise `http://192.168.1.5:5173/t/demo-spice-garden-table-01` (dono same Wi-Fi pe).

## C. Automatic tests (sab PASS hone chahiye)
| Command | Kya check karta hai | Kitna time |
| --- | --- | --- |
| `npm run check` | lint + TypeScript + 77 unit tests + production build + build mein koi secret nahi | ~1 min |
| `npm run db:test:local` | 240 database tests (security, orders, bill maths, offline, analytics, IST dates) | ~10 sec |
| `npm run test:e2e` | 69 browser tests: phone + desktop, customer + owner ek saath, offline (net band/chalu), accessibility, screenshots | ~7 min |
| `bash scripts/attack-test.sh` | 32 hacker attacks → sab BLOCKED | ~10 sec |
| `bash scripts/backup-restore-test.sh` | backup → encrypt → restore → har table ki ginti same | ~10 sec |
| `bash scripts/check-git-history.sh` | poori git history mein koi secret nahi | 1 sec |
| `bash scripts/lighthouse/run.sh` | customer menu ki mobile speed (93) / accessibility (100) / best practices (96) | ~1 min |

GitHub pe push karte hi yahi sab **CI** mein khud chalte hain (Actions tab).
Screenshots dekhne ho: `e2e/screenshots/fit/` (phone pe bina scroll kya dikhta hai), `e2e/screenshots/phone/`, `e2e/screenshots/desktop/`.

## D. Haath se test (15 minute, do phone + laptop)
1. Laptop: owner login → **Start shift**.
2. Phone 1: table 1 QR → Masala Dosa (Hot + Extra butter) + Butter Naan → Place order.
3. Laptop: popup + sound → Accept. Phone 1: "Order accepted" bina refresh.
4. Phone 2: same table QR → kuch aur order → laptop Accept → dono phone pe ek hi bill.
5. Laptop: table 1 → Butter Naan **Not served** → **Discount** 10% "Late order".
6. Phone 1: **Request bill** → **Pay via UPI** dabao → UPI app sahi amount ke saath khule (pay mat karna).
7. Laptop: **Payment done** → Cash → Phone: "Paid, thank you". Table free.
8. Laptop Wi-Fi band → Phone 2 se order → laptop pe kuch nahi; Wi-Fi on → popup aaye. Phone pe "Restaurant system is offline" banner 1 minute baad dikhta hai.
9. Laptop Wi-Fi band → Accept dabao → "Waiting to sync" → Wi-Fi on → phone pe accepted.
10. History → aaj ka bill → Export CSV → Excel mein khole. Analytics → aaj ki sale match.
11. Settings → Strict mode ON → naya phone scan → "Please ask staff to open your table".
12. Tables → table 2 → **New QR** → purana QR scan → "This QR is not valid".

Sab sahi → `git tag v1.0` aur DEPLOY.md se live karo.
