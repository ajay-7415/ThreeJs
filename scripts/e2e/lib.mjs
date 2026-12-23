/**
 * CYBERDRIVE 2099 — end-to-end harness helpers.
 *
 * Everything runs in this process and is stopped by `stack.close()`:
 * - Vite dev server on a free port (the game, with window.__cyberdrive),
 * - the leaderboard server (server/index.js) on an ephemeral port, in-memory DB,
 * - the system Chrome through playwright-core (no browser downloads).
 */

import { createServer as createNetServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { chromium } from 'playwright-core';
import { startServer } from '../../server/index.js';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** A TCP port that was free a moment ago. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createNetServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = /** @type {import('node:net').AddressInfo} */ (srv.address());
      srv.close(() => resolve(port));
    });
  });
}

/** Chrome flags: real GPU through D3D11 on Windows (SwiftShader runs the game at ~3 % speed). */
export function chromeArgs() {
  const args = ['--ignore-gpu-blocklist', '--enable-gpu', '--autoplay-policy=no-user-gesture-required', '--mute-audio'];
  if (process.platform === 'win32') args.push('--use-angle=d3d11');
  return args;
}

/** Launch options for the system Chrome; CHROME_PATH overrides the channel lookup. */
export function chromeLaunchOptions({ headed = false, extraArgs = [] } = {}) {
  const opts = { headless: !headed, args: [...chromeArgs(), ...extraArgs] };
  const path = process.env.CHROME_PATH;
  if (path) {
    if (!existsSync(path)) throw new Error(`CHROME_PATH does not exist: ${path}`);
    return { ...opts, executablePath: path };
  }
  return { ...opts, channel: 'chrome' };
}

/**
 * Start everything a run needs.
 * @param {{ headed?: boolean, log?: (msg: string) => void }} [opts]
 */
export async function startStack(opts = {}) {
  const log = opts.log || (() => {});
  /** @type {Array<() => Promise<unknown>>} */
  const closers = [];
  const close = async () => {
    while (closers.length) {
      const fn = closers.pop();
      try {
        await fn();
      } catch (err) {
        log(`cleanup failed: ${err && err.message}`);
      }
    }
  };
  try {
    const board = await startServer({ port: 0, host: '127.0.0.1', dbPath: ':memory:', log: () => {} });
    closers.push(() => board.close());
    log(`leaderboard server ${board.url}`);

    process.env.VITE_LEADERBOARD_URL = board.url;
    const port = await freePort();
    const vite = await createViteServer({
      configLoader: 'native',
      root: ROOT,
      logLevel: 'warn',
      clearScreen: false,
      server: { port, strictPort: true, host: '127.0.0.1', hmr: false, watch: null }
    });
    await vite.listen();
    closers.push(() => vite.close());
    const appUrl = `http://127.0.0.1:${port}/`;
    log(`vite ${appUrl}`);

    const browser = await chromium.launch(chromeLaunchOptions({ headed: opts.headed }));
    closers.push(() => browser.close());
    log(`chrome ${browser.version()}`);

    return { board, vite, browser, appUrl, close };
  } catch (err) {
    await close();
    throw err;
  }
}

/** Console noise that is not an application error. */
const IGNORED_CONSOLE = [
  /KHR_parallel_shader_compile/,
  /GPU stall due to ReadPixels/,
  /\[\.WebGL-[^\]]+\] GL_/ // driver chatter some GPUs print through the console
];

/**
 * Open the game in a fresh context and record console errors and page errors.
 * @param {import('playwright-core').Browser} browser
 * @param {string} appUrl
 * @param {{ init?: string|Function, viewport?: { width: number, height: number } }} [opts]
 */
export async function openGame(browser, appUrl, opts = {}) {
  const context = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 800 } });
  // Exercise the system font fallback without depending on external network access.
  await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  if (opts.init) await context.addInitScript(opts.init);
  const page = await context.newPage();
  /** @type {string[]} */
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (IGNORED_CONSOLE.some((re) => re.test(text))) return;
    errors.push(`console.error: ${text}`.slice(0, 600));
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`.slice(0, 600)));
  page.on('crash', () => errors.push('page crashed'));
  // The console's "Failed to load resource" line has no URL; log which one failed.
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`http ${res.status()}: ${res.url()}`.slice(0, 300));
  });
  page.on('requestfailed', (req) => errors.push(`request failed (${req.failure()?.errorText}): ${req.url()}`.slice(0, 300)));
  await page.goto(appUrl, { waitUntil: 'load' });
  await waitForState(page, 'MENU', 60000);
  return { context, page, errors };
}

/**
 * @param {import('playwright-core').Page} page
 * @param {string|string[]} states
 * @param {number} [timeout]
 */
export async function waitForState(page, states, timeout = 30000) {
  const list = Array.isArray(states) ? states : [states];
  try {
    await page.waitForFunction((want) => {
      const cd = /** @type {any} */ (window).__cyberdrive;
      return !!cd && want.includes(cd.gameState.current);
    }, list, { timeout, polling: 100 });
  } catch {
    const now = await gameStateOf(page).catch(() => 'unknown');
    throw new Error(`expected state ${list.join('|')} within ${timeout} ms, still ${now}`);
  }
}

/** @param {import('playwright-core').Page} page */
export function gameStateOf(page) {
  return page.evaluate(() => /** @type {any} */ (window).__cyberdrive?.gameState.current ?? 'booting');
}

/** @param {import('playwright-core').Page} page */
export function racePhaseOf(page) {
  return page.evaluate(() => /** @type {any} */ (window).__cyberdrive?.raceSession.phase ?? null);
}

/**
 * Steer to the centre line and boost when there is energy. Same controller as the
 * determinism tests, applied to the live input poll.
 * @param {import('playwright-core').Page} page
 */
export function installAutopilot(page) {
  return page.evaluate(() => {
    const w = /** @type {any} */ (window);
    if (w.__e2eAutopilot) return;
    const { inputSystem, playerVessel, trackManager } = w.__cyberdrive;
    const orig = inputSystem.poll.bind(inputSystem);
    inputSystem.poll = (dt) => {
      const a = orig(dt);
      const p = playerVessel.physics;
      a.steer = Math.max(-1, Math.min(1, -p.d * 0.15 - (playerVessel.lateralVelocity || 0) * 0.05));
      a.boost = playerVessel.boostEnergy > 30;
      a.brake = false;
      // hold off until close, so one press is enough at any speed
      a.jump = !p.isAirborne && !w.__e2eNoJump && !!trackManager.spline.featureAhead('gap', p.s, p.forwardVelocity * 0.2);
      return a;
    };
    w.__e2eAutopilot = true;
  });
}

/** @param {boolean} cond @param {string} message */
export function check(cond, message) {
  if (!cond) throw new Error(message);
}

/**
 * Click an element by CSS selector after it is visible.
 * @param {import('playwright-core').Page} page
 * @param {string} selector
 */
export async function click(page, selector) {
  await page.locator(selector).first().click({ timeout: 10000 });
}
