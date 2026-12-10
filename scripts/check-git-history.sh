#!/usr/bin/env bash
# Scans EVERY commit in git history (all branches) with the same secret patterns as
# check-no-secrets.sh, plus .env files ever committed. CI also runs gitleaks.
set -euo pipefail
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
git log --all -p --no-color > "$TMP/history.txt"
fail=0
if git log --all --name-only --pretty=format: | grep -E '(^|/)\.env($|\.local$|\.production$)' ; then
  echo "✗ A .env file was committed at some point."; fail=1
fi
bash "$(dirname "$0")/check-no-secrets.sh" "$TMP" >/dev/null || fail=1
[ "$fail" = 0 ] && echo "✓ No secrets in git history ($(git rev-list --all --count) commits scanned)"
exit "$fail"
