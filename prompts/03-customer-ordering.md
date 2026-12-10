# Step 3 of 5 — Customer ordering + live owner popup + fraud protection

**Start only after step 2's report is all PASS. Paste into a NEW Claude Code session.**

```text
This is step 3 of 5. Read CLAUDE.md, docs/BLUEPRINT.md and the code from steps 1-2, and run all existing tests once. Do ONLY step 3.

Customer app (/t/:qrToken, no signup, must feel fast on a cheap Android phone on 4G):
1. Cloudflare Turnstile check (use Turnstile test keys locally), verified server-side in an Edge Function or via Supabase Auth captcha, then Supabase anonymous sign-in, then customer_get_table. Invalid or old token: friendly 'This QR is not valid, please ask staff'. Suspended or expired restaurant: 'Ordering is paused'. Strict mode with table not open: menu read-only with 'Please ask staff to open your table'.
2. Menu: restaurant logo and brand colour, sticky category tabs, search, veg-only filter, lazy-loaded photos with fixed size placeholders, price, unavailable items greyed. Item bottom sheet with add-ons respecting min/max and a live price preview. Sticky cart bar with item count and total. Cart saved in localStorage per table token.
3. Place order: optional name and note (length limited), location permission asked once (optional, never blocks), idempotency key, call customer_place_order, disable the button while sending. Waiting screen with clear status; cancel allowed while pending.
4. Live status via Supabase Realtime on the customer's own session, plus refetch on reconnect, on tab focus and every 15 s. Show Accepted ('Order accepted, coming soon'), Rejected with reason, Expired, list of rounds and running bill. 'Add more' starts the next round. Offline banner when the network drops.

Owner live board:
5. Table grid coloured by status (free, open, pending, active, bill requested), pending count badge in the header, 'Start shift' button that unlocks sound and requests Screen Wake Lock.
6. New order popup with sound: table, round, items, add-ons, note, device count, location signal (inside / far + distance / not shared), waiting time. Owner can untick unavailable items, Accept, Reject with reason, Block device. Several pending orders queue one after another. The customer sees the decision instantly.
7. Strict mode: 'Open table' action on the board. Optional /kitchen view showing accepted items with a Ready button.
8. Owner app as an installable PWA (vite-plugin-pwa) with Web Push for background notifications (VAPID keys as secrets). The app shell and last-loaded data (menu, tables, open bills) are cached so the owner app opens with no internet.

OFFLINE (read docs/BLUEPRINT.md "Offline aur kamzor internet" and CLAUDE.md offline rules first):
9. Migration: processed_actions(client_action_id unique, restaurant_id, action, result, created_at) and restaurants.owner_seen_at. Every owner_* RPC that changes orders/bills gets an optional p_client_action_id; a repeated id returns the first result without applying again. owner_heartbeat() updates owner_seen_at. Pending orders do not expire while the owner device has been offline (owner_seen_at older than 60 s); customer_get_table/customer_get_my_session return owner_online.
10. Owner outbox in IndexedDB: accept/reject/block while offline are queued with a client_action_id, shown with a 'waiting to sync' badge, replayed in order on reconnect; failures (e.g. ORDER_EXPIRED) go to a 'Could not sync' list for the owner. Menu/settings edits are disabled offline with a clear message.
11. Customer: cached menu (stale-while-revalidate), order submit auto-retries with the same idempotency key when the network returns, banner when owner device is offline ('Restaurant system is offline, your order is saved — please tell the waiter'), optional guest Wi-Fi name/password from settings shown on the 'no internet' screen and printed on the QR card.

TESTS (Playwright with two browser contexts = customer phone + owner):
- Full flow: scan -> menu -> item with add-on -> order -> owner popup -> accept -> customer sees accepted -> add more -> second round accepted -> running bill correct.
- Attack tests, each must be BLOCKED and the report must say how: tampered price/total in the request; random and regenerated (old) QR token; ordering on a closed table in strict mode; double-click submit (only one order); 6th order inside 10 minutes; blocked device; customer B reading customer A's session by changing IDs; calling owner RPCs as an anonymous user; another restaurant's item ID inside an order; XSS payload in name and note shown as plain text; qty 0 and qty 999.
- Network tests (context.setOffline): customer goes offline then online, status catches up without a refresh; customer taps Place order while offline → order arrives exactly once after reconnect; owner accepts while offline → badge 'waiting to sync' → reconnect → order accepted once on the server; same client_action_id sent twice is applied once (pgTAP); owner offline > 60 s → customer sees the offline banner and the pending order does not expire.
- @axe-core/playwright on customer pages; Lighthouse mobile performance of the menu page at least 85 (report the score).
- Screenshots of every customer screen at 360px; look at them and fix any layout problem.

Run ALL tests, fix until all pass, then give the report table and a simple explanation.
```

## Aap khud check karo (manual)

- [ ] Do asli phone + ek laptop: phone se QR scan karke order, laptop pe popup + sound aaya
- [ ] Accept dabate hi phone pe "Order accepted" bina refresh ke
- [ ] Phone ka Wi-Fi band/chalu kiya → status khud update hua
- [ ] Strict mode on → band table pe order button nahi dikha
- [ ] Report all PASS → `git commit -m "step 3: customer ordering"`
