# Step 5 of 5 — Full security audit, polish, free deploy, handover

**Start only after step 4's report is all PASS. Paste into a NEW Claude Code session.**

```text
This is step 5 of 5. Read CLAUDE.md, docs/BLUEPRINT.md, docs/SECURITY_CHECKLIST.md and all code, and run all existing tests once. First act as a security auditor and an attacker, then as a release engineer.

PART A - Security audit (fix every finding, then retest). Go through docs/SECURITY_CHECKLIST.md item by item and mark each one PASS with proof (test name, command output or file), or fix it.
1. Supabase database lint/advisors (npx supabase db lint, and the Security Advisor in the dashboard for production): zero security warnings.
2. Every table: RLS on, no direct grants to anon/authenticated beyond policies. Produce a table: RPC | who can call it | what it checks.
3. npm audit (fix high/critical), exact dependency versions locked, gitleaks over the whole git history, grep the production build (dist/) for service_role, secret, private keys: nothing found.
4. public/_headers for Cloudflare Pages: Content-Security-Policy allowing only our origin, the Supabase project URL (https and wss) and challenges.cloudflare.com; X-Frame-Options DENY; X-Content-Type-Options nosniff; Referrer-Policy strict-origin-when-cross-origin; Permissions-Policy (geolocation=(self), camera=(), microphone=()); Strict-Transport-Security. public/_redirects for SPA routing.
5. Auth: email signup disabled, minimum password length 10, captcha on anonymous sign-in, auth rate limits reviewed, owner session timeout.
6. Edge Functions: CORS limited to our domain, platform-admin check on every admin call, zod validation, no secrets in responses or logs.
7. Storage: image types only, size limit, owner writes only to own restaurant folder.
8. scripts/attack-test.ts run against the local stack. It must try and report: IDOR on order/session/item/discount IDs; RPCs with another restaurant's IDs; SQL injection strings in every text input; XSS payloads in every text field (menu names, notes, reasons, restaurant name); brute-force login; replaying idempotency keys; mass anonymous sign-ups; uploading a non-image and a too-big file; calling admin Edge Functions as an owner; changing price in the request; ordering after session close. Every attack must FAIL. Show the results table.
9. Write docs/SECURITY.md (OWASP Top 10: risk | how we handle it | test that proves it) and docs/INCIDENT.md (step-by-step: rotate keys, regenerate QRs, restore backup, suspend a restaurant, inform the owner).

PART B - Polish:
- Review every screen at 360px, 768px and 1280px using screenshots; fix spacing, alignment, empty/error/loading states and confusing words. Owner and customer text must be simple.
- Lighthouse mobile on the customer menu page: performance 90+, accessibility 95+, best practices 95+ (report scores).

PART C - Free deploy (guide me through every click I must do myself, one at a time):
1. Separate Supabase PRODUCTION project (free plan). Link it and push migrations (npx supabase db push). Set auth settings, Turnstile captcha, deploy Edge Functions, set secrets. Create the platform admin account.
2. Cloudflare Pages connected to the GitHub repo: build command npm run build, output dist, env vars only VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_TURNSTILE_SITE_KEY. Custom domain optional.
3. Turnstile production site key + secret (secret only in Supabase).
4. GitHub Actions secrets for the backup workflow; trigger it once and confirm the artifact exists.
5. Smoke test on the live URL: create a restaurant from /admin, add 3 items, 2 tables, order from two real phones, accept, pay, reset. Record the result.

PART D - Handover docs:
- docs/DEPLOY.md (how to redeploy and roll back),
- docs/NEW_CLIENT.md (onboarding a new restaurant in under 30 minutes),
- docs/OWNER_GUIDE.md in simple Hinglish (start shift, accept/reject, add-ons, not served, discount, payment done, unpaid close, regenerate QR, what to do if internet goes),
- docs/CUSTOMER_FAQ.md (short, Hinglish).

Run ALL tests from all steps one final time, then give the final report: all tests, attack results, checklist status, audit fixes, Lighthouse scores, live URL, and a list of anything I must still do by hand.
```

## Aap khud check karo (manual)

- [ ] `docs/SECURITY_CHECKLIST.md` ka har item PASS
- [ ] Attack report mein har attack **Blocked**
- [ ] Live URL pe do phone se pura dinner chala
- [ ] GitHub Actions mein backup artifact bana
- [ ] `OWNER_GUIDE.md` ek non-tech insaan ko padhaya, wo samajh gaya
- [ ] `git commit -m "step 5: security audit and deploy"` + `git tag v1.0`
