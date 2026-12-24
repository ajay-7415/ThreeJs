/** The size check must see the entry script whatever base path the build uses. */
import { afterEach, describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dirs = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function check(html, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'budget-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), html);
  writeFileSync(join(dir, 'assets', 'index-a1.js'), 'x'.repeat(5000));
  return spawnSync(process.execPath, ['scripts/bundle-budget.mjs', dir], { encoding: 'utf8', env: { ...process.env, ...env } });
}

describe('bundle budget', () => {
  it.each(['./assets/', '/assets/', 'assets/'])('counts the entry script under %s', (base) => {
    const html = `<script type="module" crossorigin src="${base}index-a1.js"></script>`;
    const ok = check(html);
    expect(ok.stdout).toContain('* assets/index-a1.js');
    expect(ok.status).toBe(0);
    expect(check(html, { INITIAL_JS_BUDGET_KB: '0.001' }).status).toBe(1);
  });

  it('fails when there is no script to measure, or it is not in the build', () => {
    expect(check('<link rel="stylesheet" href="./assets/a.css">').status).toBe(1);
    expect(check('<script type="module" src="https://cdn.test/assets/index-a1.js"></script>').status).toBe(1);
    expect(check('<script type="module" src="./assets/gone.js"></script>').stderr).toContain('gone.js');
  });
});
