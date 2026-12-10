#!/usr/bin/env node
/**
 * Enforce GEMINI §7 delivery budgets on the production build in dist/.
 *   - initial JS (entry + statically imported chunks referenced by index.html) <= 500 KB gzip
 *   - any single JS chunk <= 300 KB gzip
 * Run after `vite build`. Exits 1 when a budget is exceeded.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const INITIAL_BUDGET_KB = Number(process.env.INITIAL_JS_BUDGET_KB || 500);
const CHUNK_BUDGET_KB = Number(process.env.CHUNK_JS_BUDGET_KB || 300);

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('dist/index.html not found. Run `npm run build` first.');
  process.exit(1);
}

const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const initial = new Set();
for (const m of html.matchAll(/(?:src|href)="\/?(assets\/[^"]+\.js)"/g)) initial.add(m[1]);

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
