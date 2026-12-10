#!/usr/bin/env bash
# Lighthouse (mobile) score of the customer menu page on a production build.
set -euo pipefail
cd "$(dirname "$0")/../.."
VITE_SUPABASE_URL=http://localhost:54400 VITE_SUPABASE_ANON_KEY=lighthouse-placeholder-anon-key npx vite build --outDir dist-lh >/dev/null
node scripts/lighthouse/mock-api.mjs & API=$!
npx vite preview --outDir dist-lh --port 4180 --strictPort >/dev/null & WEB=$!
trap 'kill $API $WEB 2>/dev/null; pkill -f "vite preview --outDir dist-lh" 2>/dev/null; pkill -f "lighthouse/mock-api.mjs" 2>/dev/null; rm -rf dist-lh' EXIT
sleep 3
CHROME_PATH="${CHROME_PATH:-$(command -v google-chrome || command -v chromium || true)}" \
  npx -y lighthouse@12 http://localhost:4180/t/demo-spice-garden-table-01 \
  --only-categories=performance,accessibility,best-practices --form-factor=mobile \
  --chrome-flags="--headless=new --no-sandbox" --output=json --output-path=./lighthouse-report.json --quiet
node -e "const r=require('./lighthouse-report.json');for(const [k,v] of Object.entries(r.categories))console.log(k, Math.round(v.score*100));for(const a of ['first-contentful-paint','largest-contentful-paint','total-blocking-time','cumulative-layout-shift'])console.log(a, r.audits[a].displayValue)"
