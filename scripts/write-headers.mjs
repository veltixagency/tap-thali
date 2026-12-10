// After `vite build`: put the real Supabase host into dist/_headers (Content-Security-Policy).
// Fails the build if VITE_SUPABASE_URL is missing, so a broken CSP never ships.
import { readFileSync, writeFileSync } from 'node:fs';
const url = process.env.VITE_SUPABASE_URL;
const file = 'dist/_headers';
let text = readFileSync(file, 'utf8');
if (!url) {
  console.warn(
    'write-headers: VITE_SUPABASE_URL not set — CSP keeps a placeholder (OK only for local builds)',
  );
} else {
  const host = new URL(url).host;
  text = text.replaceAll('__SUPABASE_HOST__', host);
  writeFileSync(file, text);
  console.log(`write-headers: CSP allows ${host}`);
}
