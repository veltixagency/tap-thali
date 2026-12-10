# Bilkul shuru se: app chalana aur test karna

Ye guide ek naye laptop ke liye hai jisme kuch bhi install nahi hai. Har step ke end mein "Check" likha hai: wo sahi aaye tabhi aage badho.

---

## Step 0 — Kya chahiye

| Cheez | Kyun | Zaroori? |
| --- | --- | --- |
| Laptop: Windows 10/11, Mac ya Linux, 8 GB RAM | | Haan |
| Node.js **22** | app chalane ke liye | Haan |
| Git | code save / GitHub | Haan |
| Docker Desktop | database apne laptop pe (Option A) | Option A ke liye |
| Supabase account (free) | database cloud pe (Option B) | Option B ke liye |
| Ubuntu (Windows pe WSL) | database tests, attack test, backup test | Sirf woh 3 tests ke liye |

**Kaunsa option?** Docker Desktop chal sakta hai (8 GB+ RAM) → **Option A**. Nahi → **Option B** (free Supabase cloud project).

---

## Step 1 — Software install

1. **Node.js 22 LTS**: nodejs.org → "22 LTS" download → install (Next, Next).
2. **Git**: git-scm.com → download → install (sab default).
3. **(Option A)** **Docker Desktop**: docker.com/products/docker-desktop → install → kholo → whale icon "Running" ho.
   Windows pe install ke time "Use WSL 2" tick rehne do.
4. Naya terminal kholo (Windows: **PowerShell**, Mac: **Terminal**) aur check karo:
   ```bash
   node -v      # v22.x.x
   npm -v       # 10.x ya upar
   git --version
   docker --version   # sirf Option A
   ```
   **Check:** teeno/chaaron version dikhne chahiye.

---

## Step 2 — Project ready karo

1. `qr-ordering-final.zip` ko unzip karo, jaise `Documents/qr-ordering`.
2. Terminal us folder mein:
   ```bash
   cd Documents/qr-ordering
   npm ci
   npx playwright install chromium
   ```
   **Check:** `npm ci` "added ... packages" bole, koi ERR nahi.

---

## Step 3A — Database apne laptop pe (Docker)

1. Docker Desktop khula ho.
2. Database start karo (pehli baar 5–15 min, kuch GB download):
   ```bash
   npx supabase@latest start
   ```
   Supabase CLI **3.1.0 ya naya** chahiye (project `supabase/config.jsonc` use karta hai). `@latest` ye ensure karta hai.
   Ye apne aap saari migrations + demo data (`supabase/seed.sql`) daal deta hai.
3. End mein ye print hoga (dobara dekhna ho: `npx supabase status`):
   - **API URL** `http://127.0.0.1:54321`
   - **anon key / publishable key** (lamba text)
   - **Studio** `http://127.0.0.1:54323` (database dekhne ka page)
4. `.env` file banao:
   ```bash
   # Mac/Linux
   cp .env.example .env
   # Windows PowerShell
   copy .env.example .env
   ```
   `.env` ko Notepad/VS Code mein kholo aur bharo:
   ```
   VITE_SUPABASE_URL=http://127.0.0.1:54321
   VITE_SUPABASE_ANON_KEY=<step 3 wali anon key>
   VITE_TURNSTILE_SITE_KEY=
   VITE_VAPID_PUBLIC_KEY=
   ```
   (Turnstile aur VAPID local pe khaali rakho. **service_role key kabhi `.env` mein mat daalo.**)
5. Admin ka "Add restaurant" aur owner ka "Add staff" Edge Functions se chalte hain. Ek file banao `supabase/functions/.env`:
   ```
   ALLOWED_ORIGINS=http://localhost:5173
   ```
   Phir **doosra terminal** khol ke (isko chalta chhod do):
   ```bash
   npx supabase@latest functions serve --env-file supabase/functions/.env
   ```
6. **Teesra terminal** mein app:
   ```bash
   npm run dev
   ```
   **Check:** browser mein `http://localhost:5173/login` khule.

Band karna: `Ctrl + C` (app aur functions), phir `npx supabase stop`.
Sab demo data wapas shuru se: `npx supabase db reset`.

---

## Step 3B — Database free cloud pe (Docker nahi hai to)

Ye sirf **test project** ke liye — asli restaurant wale project mein demo data mat daalna.

1. supabase.com → Sign in → **New project** → naam `qr-ordering-test`, region **Mumbai**, password save karo → Create (2 min).
2. Terminal (project folder mein):
   ```bash
   npx supabase@latest login
   npx supabase@latest link --project-ref <project-ref>   # Project Settings → General
   npx supabase@latest db push                            # saari tables + rules
   ```
3. Dashboard → **SQL Editor** → New query → `supabase/seed.sql` ki poori file paste → **Run** (demo restaurants + logins).
4. Dashboard → Authentication → Sign In / Providers: **Allow new users to sign up = ON**, **Allow anonymous sign-ins = ON**.
5. Edge Functions:
   ```bash
   npx supabase@latest secrets set ALLOWED_ORIGINS=http://localhost:5173
   npx supabase@latest functions deploy admin-create-owner
   npx supabase@latest functions deploy owner-create-staff
   ```
6. `.env` banao (Step 3A.4 jaisa) — URL aur anon key: Dashboard → Project Settings → **API**.
7. `npm run dev` → `http://localhost:5173/login`.

---

## Step 4 — App chala ke dekho

Password sabka: **DemoPass1234** (pehli login pe naya password banana padega).

| Kaun | Email | Link |
| --- | --- | --- |
| Platform admin (aap) | admin@demo.test | http://localhost:5173/admin |
| Owner, Spice Garden | owner@spicegarden.test | http://localhost:5173/login |
| Waiter (paise ke rights nahi) | staff@spicegarden.test | http://localhost:5173/login |
| Owner, Chai Point (strict mode) | owner@chaipoint.test | http://localhost:5173/login |

**Customer page:** `http://localhost:5173/t/demo-spice-garden-table-01` (table 01 se 06).
Asli jaisa feel: owner ek window mein, customer **Incognito** window mein.

**Phone se test (same Wi-Fi):**
```bash
npm run dev -- --host
```
Terminal mein "Network: http://192.168.x.x:5173" dikhega → phone mein `http://192.168.x.x:5173/t/demo-spice-garden-table-01`.
(Option A mein `.env` ka URL bhi `http://192.168.x.x:54321` karo, warna phone database tak nahi pahunchega. Windows firewall puchhe to "Allow".)
Note: phone pe location aur "install app" sirf https (live site) pe chalte hain — local pe nahi, ye normal hai.

---

## Step 5 — Automatic tests

### Har computer pe (Windows/Mac/Linux)
| Command | Kya check karta hai | Time |
| --- | --- | --- |
| `npm run check` | code rules + TypeScript + 77 unit tests + production build + build mein koi secret nahi | ~1 min |
| `npm run test:e2e` | 69 browser tests: phone + desktop, customer + owner ek saath, net band/chalu, payment, accessibility, screenshots | ~6 min |

Browser tests ko **database ya Docker ki zaroorat nahi** (wo apna fake server use karte hain).
Result ki HTML report: `npx playwright show-report`. Screenshots: `e2e/screenshots/`.

### Linux / Mac / WSL pe (PostgreSQL chahiye)
Windows: PowerShell (Admin) mein `wsl --install` → restart → "Ubuntu" kholo → usme Node 22 install karo (`curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs`) aur project folder `/mnt/c/Users/<naam>/Documents/qr-ordering` mein jao.

```bash
sudo apt update
sudo apt install -y postgresql-16 postgresql-16-pgtap libtap-parser-sourcehandler-pgtap-perl gnupg
npm ci
```
**Mac (Homebrew):** Homebrew mein `pgtap` naam ka package **nahi hai**, isliye do hisson mein:
```bash
# 1) attack-test aur backup-restore-test ke liye itna kaafi hai
brew install postgresql@16 gnupg
# 2) sirf database tests (npm run db:test:local) ke liye: pgTAP source se + pg_prove
git clone --depth 1 https://github.com/theory/pgtap.git /tmp/pgtap
make -C /tmp/pgtap PG_CONFIG="$(brew --prefix postgresql@16)/bin/pg_config"
make -C /tmp/pgtap install PG_CONFIG="$(brew --prefix postgresql@16)/bin/pg_config"
brew install cpanminus
cpanm TAP::Parser::SourceHandler::pgTAP        # pg_prove command deta hai
export PATH="$HOME/perl5/bin:$PATH"            # agar `pg_prove` na mile (cpanm ne jo path bataya wo daalo)
```
Scripts PostgreSQL 16 khud dhoondh lete hain (`/usr/lib/postgresql/16` ya `brew --prefix postgresql@16`), `PGBIN` set karna zaroori nahi.

| Command | Kya check karta hai | Time |
| --- | --- | --- |
| `npm run db:test:local` | 240 database tests: security, bill ka hisaab, offline, analytics, India time | ~10 sec |
| `bash scripts/attack-test.sh` | 32 hacker attacks → sab **BLOCKED** | ~10 sec |
| `bash scripts/backup-restore-test.sh` | backup → encrypt → restore → har table ki ginti same | ~10 sec |
| `bash scripts/check-git-history.sh` | git history mein koi secret nahi | 1 sec |
| `bash scripts/lighthouse/run.sh` | customer menu: speed / accessibility / best practices (93 / 100 / 96) | ~1 min |

Ye `sudo apt install` Ubuntu 24.04 pe chalta hai. Purane Ubuntu pe PostgreSQL 16 ke liye pehle apt.postgresql.org repo add karna padta hai.

### Sabse aasaan: GitHub pe khud chalwao
Code GitHub pe push karo (`docs/DEPLOY.md` Step 1) → **Actions** tab → `ci` workflow upar ke **saare** tests khud chalata hai. Hara tick = sab PASS.

---

## Step 6 — Haath se test (15 min, laptop + 2 phone ya 2 incognito window)

1. Laptop: owner login → **Start shift**.
2. Customer 1: table 01 → Masala Dosa (Hot + Extra butter) + Butter Naan → **Place order**.
3. Laptop: popup + sound → **Accept**. Customer 1: "Order accepted" bina refresh. ✔
4. Customer 2: same table 01 → kuch aur order → Accept → dono ko ek hi bill dikhe. ✔
5. Laptop: table 1 dabao → Butter Naan **Not served** → **Discount** 10% "Late order" → total kam ho. ✔
6. Customer 1: **Request bill** → **Pay via UPI** button pe sahi amount. ✔
7. Laptop: **Payment done** → Cash → Confirm. Customer: "Paid, thank you!". Table free. ✔
8. Laptop ka Wi-Fi band → **Accept** dabao (naya order pe) → "Waiting to sync" → Wi-Fi on → customer pe Accepted. ✔
9. **History** → aaj ka bill → **Export CSV** → Excel mein khule. **Analytics** → aaj ki sale match. ✔
10. Settings → **Strict mode** ON → naya customer → "Please ask staff to open your table". Live board → **Open table** → ab order ho. ✔
11. Tables → table 2 → **New QR** → purana link `/t/demo-spice-garden-table-02` → "This QR is not valid". ✔
12. Waiter login (staff@spicegarden.test) → bill kholo → Payment/Discount buttons na dikhein. ✔

Sab ✔ → `docs/DEPLOY.md` se free mein live karo.

---

## Problem aaye to

| Problem | Hal |
| --- | --- |
| `supabase start`: "docker: command not found" | Docker Desktop install hi nahi hai → install karo (Mac: "Apple silicon" wala), kholo, `docker --version` check karo. Ya Option B use karo |
| `supabase start`: "Cannot connect to the Docker daemon" | Docker Desktop kholo, "Running" hone do, phir dobara |
| `brew install ... pgtap`: "No available formula" | Homebrew mein pgtap nahi hai — upar Mac wale steps se source se install karo |
| `npx playwright install` pe "without first installing your project's dependencies" | Pehle `npm ci` chalao, phir `npx playwright install chromium` |
| `supabase start`: config/jsonc wala error | `npx supabase@latest ...` use karo (CLI 3.1+ chahiye) |
| Port already in use (5173 / 54321) | Purana terminal band karo, ya `npx supabase stop` |
| Login pe "Invalid API key" / kuch load nahi hota | `.env` ka URL/anon key check karo, phir `npm run dev` restart (`.env` badalne ke baad restart zaroori) |
| Demo password nahi chal raha | `npx supabase db reset` (Option A) ya seed dobara chalao (Option B) |
| "Add restaurant" / "Add staff" pe error | Edge functions wala terminal chal raha hai? `ALLOWED_ORIGINS=http://localhost:5173` sahi hai? |
| Order popup pe sound nahi | **Start shift** dabana zaroori (browser bina tap ke sound nahi chalne deta) |
| Phone pe page nahi khulta | `npm run dev -- --host`, same Wi-Fi, firewall Allow |
| `npm run test:e2e`: browser missing | `npx playwright install chromium` |
| `db:test:local`: "initdb not found" | PostgreSQL 16 install karo; Mac pe `PGBIN` set karo |
