#!/usr/bin/env node
/**
 * Enforce GEMINI §7 delivery budgets on the production build in dist/.
 *   - initial JS (entry + statically imported chunks referenced by index.html) <= 500 KB gzip
 *   - any single JS chunk <= 300 KB gzip
 * Run after `vite build`. Exits 1 when a budget is exceeded, or when index.html loads no script
 * that the budget could measure. An optional argument names another build folder.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const DIST = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../dist/', import.meta.url));
const INITIAL_BUDGET_KB = Number(process.env.INITIAL_JS_BUDGET_KB || 500);
const CHUNK_BUDGET_KB = Number(process.env.CHUNK_JS_BUDGET_KB || 300);

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('index.html not found in the build folder. Run `npm run build` first.');
  process.exit(1);
}

const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const initial = new Set();
for (const m of html.matchAll(/(?:src|href)="(?:\.?\/)?(assets\/[^"]+\.js)"/g)) initial.add(m[1]);

const entry = html.match(/<script\b[^>]*\ssrc="(?:\.?\/)?(assets\/[^"]+\.js)"/);
if (!entry) {
  console.error('index.html loads no script from assets/, so there is nothing to measure.');
  process.exit(1);
}
const missing = [...initial].filter((file) => !existsSync(join(DIST, file)));
if (missing.length > 0) {
  console.error(`index.html names files that are not in the build: ${missing.join(', ')}`);
  process.exit(1);
}

const kb = (n) => n / 1024;
let initialGz = 0;
let failed = false;
const rows = [];
for (const name of readdirSync(join(DIST, 'assets'))) {
  if (!name.endsWith('.js')) continue;
  const rel = `assets/${name}`;
  const buf = readFileSync(join(DIST, rel));
  const gz = gzipSync(buf, { level: 9 }).length;
  const isInitial = initial.has(rel);
  if (isInitial) initialGz += gz;
  const over = kb(gz) > CHUNK_BUDGET_KB;
  if (over) failed = true;
  rows.push(`${isInitial ? '*' : ' '} ${rel.padEnd(44)} ${kb(buf.length).toFixed(1).padStart(8)} KB  ${kb(gz).toFixed(1).padStart(7)} KB gz${over ? '  OVER CHUNK BUDGET' : ''}`);
}
rows.sort();
console.log(rows.join('\n'));
console.log(`\ninitial JS (*): ${kb(initialGz).toFixed(1)} KB gzip / budget ${INITIAL_BUDGET_KB} KB`);
if (kb(initialGz) > INITIAL_BUDGET_KB) {
  console.error('Initial JS bundle is over budget (GEMINI §7).');
  failed = true;
}
process.exit(failed ? 1 : 0);
