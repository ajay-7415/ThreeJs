#!/usr/bin/env node
/**
 * CYBERDRIVE 2099 — end-to-end smoke + resilience runner.
 *
 *   npm run e2e                       all flows
 *   npm run e2e -- --only editor      flows whose name contains "editor"
 *   npm run e2e -- --headed           watch it in a window
 *
 * Starts its own Vite, leaderboard server and Chrome, and stops all three on exit
 * (also on Ctrl+C). Needs a local Chrome (or CHROME_PATH); downloads nothing.
 */

import { startStack } from './lib.mjs';
import { SMOKE_FLOWS } from './flows.mjs';
import { RESILIENCE_FLOWS } from './resilience.mjs';
import { MOVES_FLOWS } from './moves.mjs';
import { GRAPHICS_FLOWS } from './graphics.mjs';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

const only = value('--only');
const flows = [...SMOKE_FLOWS, ...MOVES_FLOWS, ...RESILIENCE_FLOWS, ...GRAPHICS_FLOWS].filter((f) => !only || f.name.includes(only));
if (flows.length === 0) {
  console.error(`no flow matches "${only}"`);
  process.exit(2);
}

const log = (msg) => console.log(`  · ${msg}`);
let stack = null;
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  if (stack) await stack.close();
};
process.on('SIGINT', () => { stop().finally(() => process.exit(130)); });

let failed = 0;
try {
  stack = await startStack({ headed: flag('--headed'), log });
  for (const flow of flows) {
    const t0 = Date.now();
    try {
      await flow.run({ browser: stack.browser, appUrl: stack.appUrl, board: stack.board, log });
      console.log(`✓ ${flow.name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    } catch (err) {
      failed++;
      console.log(`✗ ${flow.name} (${((Date.now() - t0) / 1000).toFixed(1)} s)\n    ${String(err && err.message).replace(/\n/g, '\n    ')}`);
    }
  }
} catch (err) {
  failed++;
  console.error(`e2e setup failed: ${err && err.stack}`);
} finally {
  await stop();
}
console.log(failed ? `\n${failed} of ${flows.length} flow(s) failed` : `\nall ${flows.length} flows passed`);
process.exit(failed ? 1 : 0);
