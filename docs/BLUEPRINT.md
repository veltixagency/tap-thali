# QR Table Ordering System – Blueprint

Source of truth for the whole project. Build prompts are in `prompts/`, not here.

## Overview

Ye system har table ko ek unique QR deta hai. Customer bina signup ke scan karke order karta hai, owner har order verify karke accept karta hai, aur payment bhi owner hi confirm karta hai. Isse fake orders, payment fraud aur galat bill teeno control me rehte hain.

**Core rule jo pura system safe banata hai:** customer sirf *request* bhejta hai. Har important cheez (order accept, discount, payment done, table reset) sirf owner ke button se hoti hai, aur saari prices server calculate karta hai, phone nahi.

### Problem jo solve hota hai

- Waiter ke bina order lena, galat order/galat bill kam hona
- Table-wise live status: kaunsi table khali, kaunsi order wait kar rahi, kaunsi bill maang rahi
- Add-on aur extra orders (2nd/3rd round) ek hi table bill me jud jaate hain
- Aaj ki kamai, table-wise kamai, top items, sab ek dashboard me

### ₹0 tech stack

| Part | Tool | Kyun |
| --- | --- | --- |
| Frontend | React + Vite + TypeScript + Tailwind | Ek hi app me customer + owner + admin |
| Hosting | Cloudflare Pages (free) | Free plan pe commercial use allowed. Vercel Hobby sirf non-commercial use ke liye hai, clients ko bechne ke liye use mat karna |
| Database + Auth + Realtime + Storage | Supabase (free) | Postgres, login, live updates, image storage ek jagah |
| Bot protection | Cloudflare Turnstile (free) | Captcha bina customer ko pareshan kiye |
| QR generate | `qrcode` npm library (browser me) | Koi paid API nahi |
| Backup | GitHub Actions (free) se roz raat database dump | Data loss se bachav |
| Notification | Browser sound + popup + PWA (owner ke phone/tablet pe) | SMS ka kharcha nahi |

Supabase free limits (Dec 2026): 500 MB database per project, 1 GB file storage, 200 realtime connections ek saath, 2M realtime messages/month. Free project 7 din bina activity ke pause ho jata hai; chalti restaurant me roz orders aate hain to problem nahi.

## Roles aur complete flows

System me 3 log hain: **Customer** (bina login), **Owner/Staff** (login), **Super Admin** (aap, jo restaurants banata hai).

### Customer flow

1. Table pe laga QR scan kiya → URL khula: `/t/<random-table-token>` (table number URL me nahi hota)
2. Phone pe anonymous session banta hai (koi signup, phone number, OTP nahi). Turnstile check background me
3. Menu: category, photo, price, veg/non-veg tag, "out of stock" items grey
4. Item kholo → add-ons choose karo (jaise "Extra garlic naan × 2, +₹60 each") → cart
5. Cart me total sirf preview; asli total server banata hai → optional naam/note → **Place order**
6. Screen: "Restaurant aapka order confirm kar raha hai…"
7. Owner ne accept kiya → "Order accepted, jald hi aa raha hai" + running bill. Reject → reason dikhta hai
8. **Add more** → naya round → owner accept → same table bill me judega
9. **View bill / Request bill** → items, add-ons, discount, tax, total
10. Pay: shop ka UPI QR, ya "Pay with UPI" button (exact amount bhara UPI link)
11. Owner ne "Payment done" dabaya → customer ke phone pe "Paid ✔ Thank you" → session band
12. Next customer scan karega → nayi khaali table

### Owner flow

1. Admin ki di hui ID/password se login → pehli baar password change zaroori
2. **Start shift** button (sound allow + screen on)
3. Live table board: har table ka colour = status
4. Naya order → **popup + sound**: table, items, add-ons, note, kitne phones, location signal
5. Popup: item untick (out of stock) → **Accept** ya **Reject + reason**
6. Accept karte hi popup band, customer ko turant "accepted"
7. Table detail: rounds, bill, item "not served", discount (reason ke saath)
8. **Payment done** (UPI/Cash/Card) → table **auto reset**, history me save
9. Dashboard: aaj ki sale, table-wise, top items, history, filters

### Super Admin flow

1. Naya restaurant: naam, slug, owner email, temporary password
2. Owner ka password reset
3. Restaurant active/suspend (monthly fee nahi di to)
4. Support ke liye restaurant data dekh sakte ho; customer ka personal data hota hi nahi

## Table session lifecycle

States: **Free → Order pending → Active → Bill requested → Paid + closed → Free**

| From | To | Kaun karta hai |
| --- | --- | --- |
| Free | Order pending | Customer order place karta hai (strict mode me pehle staff table open karta hai) |
| Order pending | Active | Owner accept |
| Order pending | Free | Owner reject (pehla round) ya 10 min me expire |
| Active | Order pending | Customer "Add more" (naya round) |
| Active | Bill requested | Customer "Request bill" |
| Bill requested | Paid + closed | Owner "Payment done" |
| Paid + closed | Free | Automatic reset |
| Kisi bhi state se | Free | Owner "Close as unpaid" |

Har phone ka apna session: ek table pe 4 phone = 4 open sessions = 4 bills (Dec 2026 se, migration 032).

## Fake order aur fraud protection

Bina staff ke check ke koi system 100% fake order nahi rok sakta. Isliye 6 layers:

| # | Layer | Kya rokta hai | Kaise |
| --- | --- | --- | --- |
| 1 | **Owner accept** | Ghar baithe fake order | Har round pending rehta hai jab tak owner accept na kare |
| 2 | **Strict mode: "Table open"** | QR ki photo se bahar se order | Staff table "Open" kare tabhi order button. Rush me owner "auto-open on first order" mode use kar sakta hai |
| 3 | Unguessable QR token | URL badal ke dusri table | 20+ char random token. "Regenerate QR" se purana QR bekaar |
| 4 | Session close | Purane customer ka baad me order | Payment ke baad session hamesha ke liye band |
| 5 | Location + device signal (soft) | Door se order | Popup me "✔ andar / ⚠ 2 km door / ? nahi di". Sirf signal, block nahi |
| 6 | Spam limits | Bot, prank, flood | Turnstile; 1 pending order per phone; 10 min me max 5 orders; qty 1–20; pending 10 min me expire; block device |

**Price fraud:** phone sirf item ID, qty, add-on ID bhejta hai. Price/total/tax/discount database function calculate karta hai.

**Payment fraud:** screenshot ki koi value nahi. Sirf owner ka "Payment done" table band karta hai. UPI link me exact amount + note "Table 5 – Bill #123".

## Billing, add-ons, discount aur payment

Ek phone ka session = ek bill. Us phone ke saare accepted rounds us bill me judte hain; dost ka phone alag bill hai. Payment ke baad naya order = naya bill.

### Add-ons

- Item ke add-on groups: "Extra" (optional, max 5), "Spice level" (required, choose 1)
- Har option ki price: "Extra garlic naan +₹60"
- Order ke time price **snapshot** hoti hai; baad me menu price badli to purane bills nahi badlenge

### Bill formula

Total = Σ(accepted active items × qty) − Discount + Tax, round off to nearest rupee.
Rejected round, cancelled aur "not served" items bill me nahi aate. Tax % owner settings me (GST nahi to 0; rate CA se confirm karo).

### Discount (sirf owner)

- Item level: *Not served* mark → bill se hat jaata hai
- Bill level: flat ₹ ya %, reason zaroori
- Har discount audit log me. Staff ka discount permission owner on/off kare
- Customer ko bill me discount line dikhti hai

### Payment flow

1. Customer "Request bill" → status *Bill requested*
2. Shop ka UPI QR ya "Pay ₹840 via UPI" (upi:// link)
3. Owner UPI app me check → **Payment done** → method (UPI / Cash / Card / Split)
4. Ek transaction: payment save, session paid + closed, table free
5. Customer: "Paid ✔"

Edge cases: bina pay gaya → "Close as unpaid" + note. Galti se payment done → 5 min **Undo**, phir sirf owner ka "Reopen bill" (audited). Payment gateway v1 me nahi (fee lagti hai).

## Database design

Har business table me `restaurant_id` (multi-restaurant ready).

| Table | Main columns | Note |
| --- | --- | --- |
| `restaurants` | id, name, slug, logo_url, brand_color, upi_id, upi_payee_name, tax_percent, strict_mode, geo_lat, geo_lng, geo_radius_m, is_active, plan_expires_at | Settings |
| `staff` | restaurant_id, user_id, role (owner / staff), can_discount, can_mark_paid, must_change_password | Auth user se link |
| `platform_admins` | user_id | Sirf aap |
| `tables` | id, restaurant_id, number, label, qr_token (unique), is_active, is_open | |
| `categories` | id, restaurant_id, name, sort_order, is_active, deleted_at | |
| `menu_items` | id, restaurant_id, category_id, name, description, price, cost_price, image_url, is_veg, is_available, sort_order, deleted_at | |
| `modifier_groups` | id, restaurant_id, item_id, name, min_select, max_select | |
| `modifier_options` | id, restaurant_id, group_id, name, price, is_available | |
| `table_sessions` | id, restaurant_id, table_id, status, opened_by, opened_at, closed_at, subtotal, discount_total, tax_total, grand_total, bill_no | Partial unique index: one open session per phone at a table |
| `session_devices` | session_id, device_user_id, first_seen, geo_status, is_blocked | Anonymous phone |
| `orders` (rounds) | id, restaurant_id, session_id, round_no, status, device_user_id, idempotency_key (unique), note, customer_name, placed_at, decided_at, decided_by, reject_reason, expires_at | |
| `order_items` | id, order_id, menu_item_id, name_snapshot, unit_price_snapshot, qty, modifiers_snapshot (json), line_total, status (active / not_served / cancelled) | |
| `discounts` | id, restaurant_id, session_id, order_item_id (nullable), type (flat / percent), value, amount, reason, created_by | |
| `payments` | id, restaurant_id, session_id, amount, method, marked_by, marked_at, reversed_at | |
| `audit_log` | id, restaurant_id, actor_id, action, entity, entity_id, before, after, created_at | Never deleted |

**RPC functions** (customers never touch tables directly):

- `customer_get_table(qr_token)`, `customer_place_order(qr_token, items, idempotency_key, geo)`, `customer_get_my_session()`, `customer_request_bill()`, `customer_cancel_pending_order(order_id)`
- Owner: `owner_decide_order`, `owner_mark_item`, `owner_add_discount`, `owner_remove_discount`, `owner_mark_paid`, `owner_undo_payment`, `owner_reopen_bill`, `owner_close_unpaid`, `owner_set_table_open`, `owner_set_table_count`, `owner_regenerate_qr`, `owner_block_device`, `owner_unblock_device`, `owner_get_session`
- Account/admin: `staff_mark_password_changed`, `admin_set_restaurant_status`, `admin_create_restaurant` (service_role only, via Edge Function)
- `app_private.recalculate_session_total(session_id)` — bill logic ek hi jagah (private, not callable from the app)
- Extra table `blocked_devices` (restaurant_id, device_user_id) — phone block is per restaurant
- Step 3 (live + offline): `owner_live_board()`, `owner_heartbeat()`, optional `p_client_action_id` on every owner function that changes orders/bills (table `processed_actions` = applied once), `restaurants.owner_seen_at`, `guest_wifi_name/password`
- Realtime: database triggers send a tiny "changed" ping on private channels `restaurant:<id>` (staff only) and `session:<id>` (phones in that bill); apps then refetch through the RPCs. No customer data travels in the ping. Supabase dashboard → Realtime → turn OFF "Allow public access".
- Web Push: table `push_subscriptions`, `owner_save_push_subscription()`, Edge Function `push-new-order` (called by a Database Webhook on INSERT into `orders`)
- Permission list for every function: `supabase/migrations/*_function_grants.sql`. Error codes: `docs/ERROR_CODES.md`

## Security, privacy aur zero data loss

### Customer data

- Customer se phone/email liya hi nahi jaata (naam optional)
- Har phone = Supabase anonymous user; RLS se sirf apna session dikhe
- Session band → purana phone us bill ko nahi dekh sakta
- Ek restaurant ka owner dusre ka data kabhi nahi dekh sakta
- `service_role` key kabhi frontend me nahi

### Owner login

- Admin email + temporary password banata hai; pehli login pe change zaroori
- Public signup band
- Staff accounts limited permissions ke saath

### Zero data loss

| Khatra | Bachav |
| --- | --- |
| Double tap → 2 orders | `idempotency_key` |
| Net gaya cart banate waqt | Cart localStorage me |
| Realtime event miss | Reconnect, tab focus, har 15 sec refetch |
| Owner tab band | Orders DB me pending; kholte hi popup |
| Bill aadha save | Payment + close + free = ek transaction |
| Menu edit se purana bill badla | Price snapshots |
| Galti se delete | Soft delete; orders/payments kabhi delete nahi |
| Supabase problem | Nightly encrypted `pg_dump` via GitHub Actions + CSV export |
| Galat action | Audit log + 5 min undo |

## Offline aur kamzor internet (zaroori)

Faisla (Dec 2026): **cloud wala system hi rahega, lekin net jaane pe kuch rukega ya khoyega nahi.** Har client pe ₹0 mein chalta hai, laptop zaroori nahi.

Sach: customer ka phone aur owner ka device bina network ke baat nahi kar sakte. Customer apne mobile data se order karta hai; owner ka device restaurant Wi-Fi ya apne phone ke data/hotspot se.

### Owner device (sabse zaroori)

| Halat | Kya hoga |
| --- | --- |
| Net chala gaya | App band nahi hota (PWA: app ki files phone mein saved). Upar banner: "Offline — aakhri saved data dikh raha hai" |
| Offline mein Accept / Reject / Not served / Discount / Payment done | Action phone ki **outbox** (IndexedDB) mein save, screen pe "sync baaki" badge. Net aate hi same order mein server ko bheja jaata hai |
| Ek hi action do baar pahunch gaya | Har action ki apni ID (`client_action_id`); server `processed_actions` table se duplicate pehchaan ke dobara apply nahi karta |
| Offline ke beech kuch badal gaya (jaise order expire ho gaya) | Server code wapas deta hai; owner ko "Sync nahi ho paaya" list dikhti hai, wahi decide karta hai. Kuch chupchaap nahi badalta |
| Menu / settings / staff edit | Offline mein band, saaf message: "Ye badlav internet aane pe karein" (galat data se bachav) |
| Owner device kitni der se offline hai | Owner app har 30 sec "heartbeat" bhejta hai (`restaurants.owner_seen_at`) |

### Customer phone

| Halat | Kya hoga |
| --- | --- |
| Net kamzor / beech mein gaya | Cart phone mein saved; "Place order" same idempotency key ke saath apne aap dobara bheja jaata hai jab net aaye (double order nahi) |
| Menu dobara kholna | Pichli baar ka menu phone mein cache, turant khulta hai; net aate hi update |
| Status | Net aate hi apne aap refresh (realtime + 15 sec polling) |
| Restaurant ka owner device offline (heartbeat 60 sec se purana) | Customer ko dikhega: "Restaurant ka system abhi offline hai, order save hai — waiter ko bata dijiye." Pending order 10 min mein expire **nahi** hoga jab tak owner device wapas online na aaye |
| Customer ke paas data hi nahi | "Internet nahi hai, waiter ko bulaiye" + QR card pe restaurant ka guest Wi-Fi naam/password (owner chahe to settings mein daale) |

### Kya offline mein possible nahi (honest)

- Owner offline ho to **naye** orders uske paas tab tak nahi dikhte jab tak net wapas na aaye (orders cloud mein safe rehte hain). Isliye counter device ke liye backup: phone ka hotspot.
- Payment ka "Paid" customer ke phone pe tab dikhega jab owner ka sync ho jaaye.
- Pura bina-internet (local laptop server) mode abhi nahi; agar kisi client ko chahiye to baad mein alag add-on.

## Owner dashboard aur analytics

Owner app = PWA, counter pe ek Android phone/tablet pe khula rahe.

| Page | Kya hoga |
| --- | --- |
| Live board | Table grid by status colour, pending count |
| Order popup | Table, round, items, note, phones, location, Accept/Reject/Block |
| Table detail | Rounds, bill, not served, discount, Payment done, Close unpaid, Regenerate QR |
| Kitchen view (optional) | Accepted items + Ready |
| Menu | Categories, items, photo, price, cost price, add-ons, available toggle |
| Tables & QR | Tables count → QR → A4 print sheet |
| History | Filters, bills, CSV export |
| Analytics | Sales, profit, table-wise, top items, hourly |
| Settings | UPI, tax, strict mode, location, staff, password |

Analytics (Asia/Kolkata time): aaj/hafta/mahina sale; profit = sale − (cost_price × qty) − discount; table-wise; top 10 items; hourly rush; discounts, rejects, unpaid closes; average bill.

Notifications: sound sirf "Start shift" ke baad; Screen Wake Lock; Web Push (iPhone pe sirf Home Screen install ke baad).

## Kitchen ticket (KOT) print

Added Dec 2026 (owner of the repo agreed). Admin switch `kot`: Basic off, Standard / Premium on, per restaurant changeable.

- Printing uses the browser's own print, so any printer that works with the device works (Windows driver, Android print app). No printer SDK.
- Auto print is OFF until someone switches it on, on the device with the printer. Settings and the "already sent" list are on that device only (localStorage).
- One ticket per accepted round, printed once. Round 2+ says Add-on. A second print says Reprint. No prices.
- Pay-first parcels print after payment; pay-at-pickup parcels right after accept.
- A cancel that staff allow prints CANCELLED, if this device printed the first ticket. The board sends `kitchen_cancelled` (last 10 min).
- The browser cannot see if paper came out: the app only says "Sent to printer".
- Orders older than 2 hours are not printed by themselves.
- Silent print on Windows: start Chrome with `--kiosk-printing` (prints on the default printer).

## Own bill per guest, live menu, new Live page

Added Dec 2026 (migration `20261229000032_own_bill_live_menu.sql`).

- Name is required for every table order. Every accepted order has its own token; name, table and token(s) are on the token card, bill and receipt.
- `owner_table_bills(table)` gives all running and recently paid bills of a table. "Pay bills together" marks each bill paid on its own, so every guest keeps their own receipt.
- Right after payment the guest sees only "Call waiter"; after a page refresh "Order again" shows too.
- Live menu: any change to dishes, prices, categories, options, tables or shop switches raises `menu_version` and sends a ping on `menu:<restaurant_id>`. Open guest pages load the menu again. Without the ping, a 15 second check during an order does it.
- Guest pages are light only (`color-scheme: only light`).
- Live page colours: saffron = new, mint = on time, light saffron = 10 min, red = late (new 3 min, cooking 15 min), blue = bill, deep green = calls and main buttons.

## Multi-restaurant plan aur honest limits

Ek codebase, ek database, har restaurant ek row. Naya client = admin panel me "Add restaurant". Branding per client: logo, colour, cover (settings se).

Pricing: one-time setup fee + monthly fee. `plan_expires_at` ke baad warning, phir ordering paused (data safe).

Limits:
- 100% fake order block bina staff ke possible nahi → owner accept + strict mode
- UPI automatic verify nahi (bina gateway)
- Owner dashboard band → order ka pata nahi chalega
- Internet band = system band
- Profit sirf cost price daalne pe sahi
