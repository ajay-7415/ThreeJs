#!/usr/bin/env node
/**
 * Count lines of project code (source, tests, tooling, markup, styles).
 * Skips generated and vendored folders. Usage:
 *   node scripts/loc.mjs            table by area + total
 *   node scripts/loc.mjs --json     machine-readable
 *   node scripts/loc.mjs --min 40000   exit 1 if the total is below the target
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'coverage', '.vite', 'playwright-report', 'test-results']);
const EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.html', '.css', '.glsl', '.json']);
const SKIP_FILES = new Set(['package-lock.json']);

/** @param {string} dir @param {string[]} out */
function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (EXTS.has(extname(name)) && !SKIP_FILES.has(name)) out.push(full);
  }
  return out;
}

/** Area = first path segment (src/ui, src/core ... are grouped under src/<sub>). */
function areaOf(rel) {
  const parts = rel.split(sep);
  if (parts.length === 1) return '(root)';
  if (parts[0] === 'src' && parts.length > 2) return `src/${parts[1]}`;
  return parts[0];
}

const files = walk(ROOT, []);
const byArea = new Map();
let total = 0;
let blank = 0;
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  const lines = text.length ? text.split(/\r?\n/) : [];
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const n = lines.length;
  blank += lines.filter((l) => l.trim() === '').length;
  total += n;
  const area = areaOf(relative(ROOT, f));
  const a = byArea.get(area) || { files: 0, lines: 0 };
  a.files++;
  a.lines += n;
  byArea.set(area, a);
}

const args = process.argv.slice(2);
const rows = [...byArea.entries()].sort((x, y) => y[1].lines - x[1].lines);

if (args.includes('--json')) {
  console.log(JSON.stringify({ total, blank, files: files.length, areas: Object.fromEntries(rows) }, null, 2));
} else {
  const w = Math.max(...rows.map(([k]) => k.length), 8);
  for (const [k, v] of rows) console.log(`${k.padEnd(w)}  ${String(v.files).padStart(4)} files  ${String(v.lines).padStart(7)} lines`);
  console.log('-'.repeat(w + 30));
  console.log(`${'TOTAL'.padEnd(w)}  ${String(files.length).padStart(4)} files  ${String(total).padStart(7)} lines  (${blank} blank)`);
}

const minIdx = args.indexOf('--min');
if (minIdx !== -1) {
  const min = Number(args[minIdx + 1]);
  if (Number.isFinite(min) && total < min) {
    console.error(`LOC ${total} is below the target ${min}`);
    process.exit(1);
  }
}
