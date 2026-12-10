# Step 3 — kya bana, kaise chalta hai (simple words)

## Customer (phone, no signup)
- `/t/<qr_token>` khulte hi menu aata hai (pichla menu phone mein saved bhi rehta hai, isliye kamzor net mein turant dikhta hai).
- Phone ko ek "anonymous login" milta hai (Turnstile bot-check ke baad). Naam, number, kuch nahi maanga jaata.
- Cart phone mein saved rehta hai. "Place order" dabate hi order pehle phone mein save hota hai, phir server pe jaata hai.
  Net nahi hai to har 8 sec + net aate hi **usi idempotency key** ke saath dobara bhejta hai → double order kabhi nahi.
- Status live update hota hai (Realtime ping + har 15 sec + tab wapas khulne pe + net wapas aane pe).

## Owner live board (`/owner`)
- Table grid: Free / Closed / New order / Eating / Bill asked.
- "Start shift" = sound unlock + screen on (Wake Lock) + background notifications (Web Push, agar set ho).
- Popup: items untick, Accept, Reject (reason), Block phone. Ek ke baad ek, sabse purana pehle.
- Har Accept/Reject/Block/Open table **outbox** (IndexedDB) se jaata hai: offline ho to "Waiting to sync",
  net aate hi pehle heartbeat, phir same order mein bhejta hai. Server `client_action_id` yaad rakhta hai → ek hi baar lagta hai.
  Server mana kare (jaise customer ne cancel kar diya) to "Could not sync" list mein dikhta hai — chupchaap kuch nahi.
- Har 20 sec heartbeat. 60 sec se zyada heartbeat na aaye to customer ko banner dikhta hai aur waiting order expire nahi hota.
- Offline mein Menu / Tables / Settings edit band (form disabled + message). Live board aur orders chalte rehte hain.

## Files jo important hain
| File | Kaam |
| --- | --- |
| `supabase/migrations/20261210000008_live_and_offline.sql` | processed_actions, heartbeat, live board, realtime pings, Wi-Fi |
| `supabase/migrations/20261210000009_web_push.sql` | push subscriptions |
| `src/customer/*` | customer menu, item sheet, cart, order status |
| `src/lib/cart.ts` | cart maths (sirf preview; asli price database banata hai) |
| `src/lib/outbox.ts` | owner offline outbox |
| `src/lib/live.ts`, `src/owner/LivePage.tsx`, `src/owner/OrderPopup.tsx` | live board, sound, popup |
| `src/sw/sw.ts` | service worker: offline app shell + push notification |
| `supabase/functions/push-new-order` | "New order" notification bhejne wala function |

## Commands
```bash
npm run dev                 # app chalao (http://localhost:5173)
npm run check               # lint + types + unit tests + build + secret scan
npm run db:test:local       # database tests (195)
npm run test:e2e            # browser tests (phone + desktop)
bash scripts/lighthouse/run.sh   # customer menu ka mobile Lighthouse score
```

## Deploy ke time (step 5) yaad rakhna
- Realtime → "Allow public access" OFF.
- Database Webhook: INSERT on `orders` → Edge Function `push-new-order`, header `x-webhook-secret`.
- Secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUSH_WEBHOOK_SECRET`, `TURNSTILE_SECRET_KEY`.
- Frontend env: `VITE_TURNSTILE_SITE_KEY`, `VITE_VAPID_PUBLIC_KEY`.
