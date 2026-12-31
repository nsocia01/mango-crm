// Puts the shared rules into the practice page. node review-tool/build.mjs <out.html>
import fs from 'node:fs';
const r = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
fs.writeFileSync(process.argv[2], r('./practice.html').replace('/*ENGINE*/', () => r('../supabase/functions/review-tool/engine.js').replace('export const', 'const')));
