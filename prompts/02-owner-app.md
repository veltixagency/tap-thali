# Step 2 of 5 — Design system + owner and admin app

**Start only after step 1's report is all PASS. Paste into a NEW Claude Code session.**

```text
This is step 2 of 5. Read CLAUDE.md and docs/BLUEPRINT.md, then review the existing code and run all existing tests once to confirm they pass. Do ONLY step 2. Do not weaken any step 1 security rule; if you must change one, stop and ask me.

PART A - Design system (src/ui):
- Tokens: warm restaurant palette (cream background, deep orange primary, green success, red danger, neutral greys), 8px spacing scale, radius, shadows, font Inter. Customers use a light theme; the owner app also supports dark mode. Restaurant brand colour can override the primary colour on customer pages.
- Components: Button (primary, secondary, danger, ghost, loading), Input with label/help/error, Textarea, Select, Toggle, Stepper (- qty +), Card, Modal, BottomSheet, Toast, Badge (status colours), Skeleton, EmptyState, ErrorState, ConfirmDialog, PageHeader, TabBar, OfflineBanner.
- Every component: keyboard accessible, visible focus ring, 44px tap targets, works at 360px. Make a simple /dev/ui page that shows all components (dev only).

PART B - Owner app (mobile and tablet first):
1. Login, forced password change on first login, logout, session timeout.
2. Navigation: Live board (placeholder), Menu, Tables & QR, History (placeholder), Analytics (placeholder), Settings.
3. Menu manager: categories (add, rename, reorder, hide), items (name, description, price, cost price, veg/non-veg, photo, available toggle, reorder, soft delete with undo), add-on groups with min/max and options. Images compressed in the browser to WebP under 300 KB. Storage policy: owner can write only inside their own restaurant folder, only image types; public read for menu images.
4. Tables & QR: set number of tables, rename/deactivate, QR per table (qrcode library) pointing to /t/<qr_token>, Regenerate QR with confirm, Print page: A4, 6 QR cards per page with restaurant name, table number and 'Scan to order'.
5. Settings: name, logo, brand colour, UPI ID, UPI payee name, tax %, strict mode, location (use current location) + radius, staff accounts with permissions (can_discount, can_mark_paid), change password.
6. Super admin (/admin): list/create restaurants (uses the admin-create-owner Edge Function), suspend/activate, set plan_expires_at, send owner password reset.

TESTS:
- Vitest + Testing Library: every form shows validation errors correctly; Stepper and Toggle behave correctly.
- Playwright E2E: owner logs in and must change password; creates category, item with photo and add-on group; toggles out of stock; sets 10 tables; opens the print page; regenerates a QR and the old token no longer works. Owner A cannot see restaurant B data on any screen or by editing URLs. Staff without can_discount does not see discount controls.
- @axe-core/playwright on every owner and admin page: zero serious or critical issues.
- Take screenshots at 360px and 1280px of every page into e2e/screenshots, look at them yourself, and fix anything that overlaps, overflows or looks broken.

Run ALL tests (old and new), fix until all pass, then give the report table, the screenshot list and a simple explanation.
```

## Aap khud check karo (manual)

- [ ] `npm run dev` → phone pe (same Wi-Fi, laptop ka IP) owner app khula
- [ ] Ek item photo + add-on ke saath bana
- [ ] 10 tables ke QR ka print preview A4 pe sahi dikha
- [ ] Restaurant B ke owner se login → restaurant A ka kuch nahi dikha
- [ ] Report all PASS → `git commit -m "step 2: owner app"`
