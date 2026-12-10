# Project rules (read before every task)

This repo builds a QR table-ordering web app for restaurants. These rules apply to every session and every step. You may ADD rules here when the owner agrees; never remove or weaken one.

## Scope
- Source of truth: `docs/BLUEPRINT.md`. Never add a feature that is not in it; ask first.
- The build runs in 5 steps (`prompts/01` … `prompts/05`). Work only on the current step. Never start the next step.
- If something in the blueprint is unclear or conflicts, stop and ask instead of guessing.

## Stack (do not change without asking)
React + Vite + TypeScript (strict) + Tailwind + React Router + zod · Supabase (Postgres, Auth incl. anonymous sign-in, Realtime, Storage, Edge Functions) · Cloudflare Pages + Turnstile · Vitest, Testing Library, Playwright, @axe-core/playwright, pgTAP · GitHub Actions. Everything must stay on free plans.

## Security rules
1. RLS enabled on EVERY table. Revoke all table privileges from `anon` and `authenticated`; grant only what a policy needs.
2. Customers act ONLY through specific RPC functions granted EXECUTE. Customers never insert/update tables directly.
3. Never trust the client for prices, totals, tax, discounts, restaurant_id or another user's IDs. The database computes them.
4. SECURITY DEFINER functions: `SET search_path = ''`, schema-qualified names, check the caller's identity and restaurant inside the function.
5. `service_role` key and Turnstile secret live only in Edge Functions / Supabase secrets / CI secrets. Never in frontend code, `VITE_` variables or git.
6. `.env` is gitignored; `.env.example` is committed with empty values.
7. Validate all input with zod on the client AND with constraints/checks in SQL (lengths, ranges, enums).
8. Never use `dangerouslySetInnerHTML`. Render user text as plain text.
9. Error messages shown to users never reveal SQL, stack traces or internal IDs.
10. Every owner action writes `audit_log`. Orders, payments and audit rows are never hard-deleted.
11. Public email signup is disabled. Owners are created only by the platform admin.

## Testing rules
- Every feature gets automated tests (pgTAP for database rules, Vitest for logic/components, Playwright for flows).
- Run ALL tests (old and new) before saying a task is done.
- If a test fails: fix the code, rerun everything. Never delete, skip, loosen or comment out a test to make it pass.
- End every step with this report:

| Test | What it proves | PASS/FAIL |
| --- | --- | --- |

  Then: "Not done / known issues:" list (write "none" if none), and "Commands I ran:".

## Offline rules (most important for the restaurant)
- Design in docs/BLUEPRINT.md → "Offline aur kamzor internet". The app must never lose an action because the internet dropped.
- Owner money/order actions offline go to an IndexedDB outbox and replay in order with a `client_action_id`; the database ignores duplicates (`processed_actions`).
- Customer order submit retries with the SAME idempotency key; cart and last menu are cached on the phone.
- Never show "done" for something that has not reached the server: show a clear "waiting to sync" state.
- Every offline feature needs a Playwright test using `context.setOffline(true)` → action → `setOffline(false)` → check the server state.

## UI rules
- Mobile-first: design at 360px width first, then tablet, then desktop.
- Tap targets ≥ 44px, body text ≥ 16px, WCAG AA contrast, visible focus ring.
- Every screen has loading (skeleton), empty and error states. Offline banner when network drops.
- Destructive actions need confirmation. Never show fake success; show real result from the server.
- Simple words for owners and customers. All UI strings in `src/lib/strings.ts` (Hindi can be added later).
- Use the design system in `src/ui`; no one-off colours or spacing. Theme and its rules: `docs/DESIGN.md` (Figma "Food Delivery App" look, AA-safe).

## Teaching rule
The owner of this repo is learning. After each step explain in simple words: what you built, why, which files matter, and the exact commands to run it.

## Git
Commit at the end of each step: `step N: <short summary>`. Never commit `.env` or secrets.
