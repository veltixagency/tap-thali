# Step 4 of 5 — Bill, discount, payment, reset, history, analytics, backup

**Start only after step 3's report is all PASS. Paste into a NEW Claude Code session.**

```text
This is step 4 of 5. Read CLAUDE.md, docs/BLUEPRINT.md and the code from steps 1-3, and run all existing tests once. Do ONLY step 4.

1. Customer bill: accepted rounds, active items with add-ons, discounts, tax, round-off, total. Request bill button. 'Pay via UPI' button using a upi://pay link with payee, exact amount and note 'Table X - Bill #N', plus the text 'or scan the shop QR at the counter'. After the owner marks paid: 'Paid, thank you' screen with the final bill; the session is closed and this phone can no longer act on it.
2. Owner table detail: rounds, mark item not served / cancelled, item or bill discount with mandatory reason (respect can_discount), Payment done with method (UPI / Cash / Card / Split with amounts that must add up), 5-minute Undo, Close as unpaid with note, Reopen bill (owner only, audited). Table becomes free automatically; the next scan starts a fresh session.
3. History: date range and table filters, open any past bill, export CSV. Escape every CSV cell that starts with = + - @ to prevent formula injection.
4. Analytics in Asia/Kolkata time using SQL views/functions (not client-side loops): today/week/month sales, profit using cost_price (show an 'add cost price' hint when missing), table-wise sales, top 10 items, hourly orders, total discounts, rejected orders, unpaid closes, average bill. Simple charts that work on a phone.
5. Offline: mark item not served, discount, payment done, undo and close-unpaid also go through the owner outbox with client_action_id (see CLAUDE.md offline rules). A bill paid offline shows 'Paid — waiting to sync' on the owner screen; the customer sees Paid only after sync. Test each with context.setOffline.
6. Backup: GitHub Actions nightly workflow that runs pg_dump of the production database, encrypts it with a secret passphrase (gpg symmetric), and keeps it as a private artifact for 30 days. docs/BACKUP.md with exact restore steps.

TESTS:
- pgTAP: bill math for many cases (add-ons, not served, flat and % discount, tax, round-off, discount larger than bill is refused); discount without permission is refused; split payment must equal total; mark paid is atomic; undo after 5 minutes is refused; a closed session cannot be changed by a customer; analytics totals equal hand-calculated seed data; a bill paid at 11:59 PM IST counts for today and 12:01 AM for tomorrow.
- Vitest: CSV escaping, UPI link builder.
- Playwright: full dinner - open table, 3 rounds, one item not served, a discount, request bill, payment done, table reset, a new customer scans and sees an empty table; undo within 5 minutes works.
- Backup: run the dump locally, restore into a fresh local database, verify row counts of every table match.

Run ALL tests, fix until all pass, then give the report table and a simple explanation.
```

## Aap khud check karo (manual)

- [ ] Khud ek pura dinner chalao, bill calculator se haath se match karo
- [ ] Payment done ke baad purane phone se order try → nahi hua
- [ ] History mein bill dikha, CSV Excel mein sahi khula
- [ ] Analytics ke numbers aapke dinner se match
- [ ] Report all PASS → `git commit -m "step 4: billing and analytics"`
