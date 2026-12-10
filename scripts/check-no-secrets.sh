#!/usr/bin/env bash
# Fails if the production build contains a real secret VALUE.
# (Words like "service_role" may appear in our own safety checks; actual keys must not.)
# Run after `npm run build`.
set -euo pipefail
DIST="${1:-dist}"
if [ ! -d "$DIST" ]; then echo "No $DIST folder. Run npm run build first."; exit 1; fi
fail=0
# 1. A JWT whose payload contains "service_role" (all 3 possible base64 alignments)
if grep -rEon 'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*(c2VydmljZV9yb2xl|NlcnZpY2Vfcm9sZ|ZXJ2aWNlX3JvbG)[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*' "$DIST"; then
  echo "✗ A service_role JWT was found in $DIST."; fail=1
fi
# 2. New-style Supabase secret keys
if grep -rEon 'sb_secret_[A-Za-z0-9_-]{16,}' "$DIST"; then
  echo "✗ A Supabase secret key (sb_secret_...) was found in $DIST."; fail=1
fi
# 3. Private keys
if grep -rEln -- '-----BEGIN ([A-Z]+ )?PRIVATE KEY-----' "$DIST"; then
  echo "✗ A private key was found in $DIST."; fail=1
fi
# 4. Turnstile secret keys start with 0x4AAAAAAA and are much longer than site keys used in the app
if grep -rEon '0x4AAAAAAA[A-Za-z0-9_-]{30,}' "$DIST"; then
  echo "✗ Something that looks like a Turnstile SECRET key was found in $DIST."; fail=1
fi
[ "$fail" = 0 ] && echo "✓ No secrets found in $DIST"
exit "$fail"
