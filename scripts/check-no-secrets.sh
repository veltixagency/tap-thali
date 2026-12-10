#!/usr/bin/env bash
# Fails if the production build contains anything that looks like a secret.
# Run after `npm run build`.
set -euo pipefail
DIST="${1:-dist}"
if [ ! -d "$DIST" ]; then echo "No $DIST folder. Run npm run build first."; exit 1; fi
PATTERN='service_role|SERVICE_ROLE|sb_secret_|TURNSTILE_SECRET|BEGIN (RSA |EC )?PRIVATE KEY'
if grep -rEn "$PATTERN" "$DIST"; then
  echo "✗ Possible secret found in $DIST (see lines above)."
  exit 1
fi
# A JWT with "role":"service_role" encoded in base64 starts with this fragment.
if grep -rEn 'InNlcnZpY2Vfcm9sZS|c2VydmljZV9yb2xl' "$DIST"; then
  echo "✗ An encoded service_role key was found in $DIST."
  exit 1
fi
echo "✓ No secrets found in $DIST"
