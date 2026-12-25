/**
 * Driving moves, played with real key presses: dodge, jump, the skyway, and a gap in the road,
 * cleared and missed. The last flow repeats the bridge and the gap at 12 frames per second.
 */

import { withGame } from './flows.mjs';
import { check, click, waitForState } from './lib.mjs';

/** @param {import('playwright-core').Page} page */
async function startTimeTrial(page) {
  await page.selectOption('#qr-mode', 'TIME_TRIAL');
  await click(page, '#btn-launch');
  await waitForState(page, 'PLAYING', 10000);
  await page.waitForFunction(() => /** @type {any} */ (window).__cyberdrive.raceSession.phase === 'RACING', null, { timeout: 15000 });
  // follow the car through every rendered frame
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    const { playerVessel, engine, eventBus, trackManager } = w.__cyberdrive;
    const tick = engine._tick.bind(engine);
    w.__seen = { falls: 0, respawns: 0 };
    eventBus.on('GAP_FALL', () => { w.__seen.falls++; });
    eventBus.on('GAP_RESPAWN', () => { w.__seen.respawns++; });
    let last = 0;
    engine._tick = (/** @type {number} */ now) => {
      if (w.__frameMs && now - last < w.__frameMs) return;
      last = now;
      tick(now);
      const p = playerVessel.physics;
      const s = w.__seen;
      s.maxH = Math.max(s.maxH ?? 0, p.h);
      s.minH = Math.min(s.minH ?? 0, p.h);
      s.maxD = Math.max(s.maxD ?? 0, Math.abs(p.d));
      s.sky ||= p.onSkyway;
      const f = trackManager.spline.evaluateFrame(p.s);
      if (p.onSkyway) s.deckError = Math.max(s.deckError ?? 0, Math.abs(p.h - f.splitUpperY));
    };
  });
}

/** Put the car somewhere on the track and start watching anew. @param {import('playwright-core').Page} page @param {number} s @param {number} [d] @param {number} [speed] */
const placeCar = (page, s, d = 0, speed = 52) => page.evaluate(([s0, d0, v]) => {
  const w = /** @type {any} */ (window);
  const { playerVessel, trackManager, cameraSystem } = w.__cyberdrive;
  playerVessel.physics.reset(s0, d0);
  playerVessel.physics.forwardVelocity = v;
  playerVessel.boostEnergy = 100;
  trackManager.resetChunksAt(s0);
  cameraSystem.resetFollow = true;
  w.__seen.falls = w.__seen.respawns = w.__seen.maxH = w.__seen.minH = w.__seen.maxD = 0;
  w.__seen.sky = false;
  w.__seen.deckError = 0;
}, [s, d, speed]);

/** @param {import('playwright-core').Page} page @param {number} s */
const waitUntilAt = (page, s) => page.waitForFunction((at) => /** @type {any} */ (window).__cyberdrive.playerVessel.physics.s >= at, s, { timeout: 15000, polling: 'raf' });

/** @param {import('playwright-core').Page} page */
const seen = (page) => page.evaluate(() => {
  const w = /** @type {any} */ (window);
  const p = w.__cyberdrive.playerVessel.physics;
  return { ...w.__seen, s: p.s, d: p.d, h: p.h, airborne: p.isAirborne };
});

/** Neo-Tokyo: skyway 720-1020, gap 1065-1086. @param {import('playwright-core').Page} page @param {(msg: string) => void} log */
async function bridgeAndGap(page, log) {
  for (const speed of [52, 140]) {
    await placeCar(page, 690, 0, speed);
    if (speed > 52) await page.keyboard.down('Space');
    await waitUntilAt(page, 1021);
    const run = await seen(page);
    if (speed > 52) await page.keyboard.up('Space');
    log(`skyway from ${speed} m/s: top ${run.maxH.toFixed(2)} m, largest distance to the deck ${run.deckError.toFixed(4)} m`);
    check(run.sky && run.maxH > 5.5 && run.deckError < 0.001, `car did not follow the deck: ${JSON.stringify(run)}`);
  }

  await placeCar(page, 1000);
  await waitUntilAt(page, 1045);
  await page.keyboard.press('v', { delay: 60 });
  await waitUntilAt(page, 1110);
  const jumped = await seen(page);
  check(jumped.falls === 0 && jumped.maxH > 3 && jumped.minH > -0.01, `jump did not clear the gap: ${JSON.stringify(jumped)}`);

  await placeCar(page, 1000);
  await waitUntilAt(page, 1110);
  const alone = await seen(page);
  check(alone.falls === 0 && alone.maxH > 3, `the car did not jump the gap by itself: ${JSON.stringify(alone)}`);

  const autoJump = (on) => page.evaluate((checked) => {
    const box = /** @type {HTMLInputElement} */ (document.getElementById('toggle-auto-jump'));
    box.checked = checked;
    box.dispatchEvent(new Event('change'));
  }, on);
  await autoJump(false);
  await placeCar(page, 1040, 6);
  await page.waitForFunction(() => /** @type {any} */ (window).__seen.respawns === 1, null, { timeout: 8000 });
  await waitUntilAt(page, 1115);
  const missed = await seen(page);
  log(`missed gap: fell ${(-missed.minH).toFixed(1)} m, back on the road at d=${missed.d.toFixed(1)}`);
  check(missed.falls === 1 && !missed.airborne && missed.h === 0, `no clean respawn: ${JSON.stringify(missed)}`);
  check(await page.evaluate(() => /** @type {any} */ (window).__cyberdrive.gameState.current === 'PLAYING'), 'a fall ended the run');
  await autoJump(true);
}

/** Every way into a race, from the hangar. @type {Record<string, (page: import('playwright-core').Page) => Promise<void>>} */
const RACES = {
  ...Object.fromEntries(['GRAND_PRIX', 'OVERDRIVE_ENDLESS', 'BOSS_GAUNTLET', 'TIME_TRIAL'].map((mode) => [mode, async (page) => {
    await page.selectOption('#qr-mode', mode);
    await click(page, '#btn-launch');
  }])),
  'career event': async (page) => {
    await click(page, '#btn-career');
    await click(page, '[data-action="race"]');
  },
  'licence test': async (page) => {
    await click(page, '#btn-career');
    await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('[data-action="test"]')).click());
  },
  'custom track': async (page) => {
    await click(page, '#btn-editor');
    await click(page, '#track-editor [data-action="test-drive"]');
  }
};

/** Hold the restart key in a running race: it starts again once, and a short press does nothing. @param {import('playwright-core').Page} page @param {string} name */
async function restartWithKey(page, name) {
  await waitForState(page, 'PLAYING', 10000);
  await page.waitForFunction(() => {
    const { raceSession, playerVessel } = /** @type {any} */ (window).__cyberdrive;
    return raceSession.phase === 'RACING' && playerVessel.physics.s > 60;
  }, null, { timeout: 20000 });
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__starts = 0;
    w.__cyberdrive.eventBus.on('RACE_SESSION_START', () => { w.__starts++; });
  });
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(300);
  const starts = () => page.evaluate(() => /** @type {any} */ (window).__starts);
  check(await starts() === 0, `${name}: a short press restarts`);
  await page.keyboard.down('Backspace');
  await page.waitForFunction(() => /** @type {any} */ (window).__starts > 0, null, { timeout: 8000 });
  const fresh = await page.evaluate(() => {
    const { raceSession, playerVessel, gameState } = /** @type {any} */ (window).__cyberdrive;
    return { state: gameState.current, elapsed: raceSession.elapsedMs, s: playerVessel.physics.s, shield: playerVessel.shield === playerVessel.maxShield };
  });
  check(fresh.state === 'PLAYING' && fresh.elapsed < 1500 && fresh.s < 60 && fresh.shield, `${name}: not a fresh race ${JSON.stringify(fresh)}`);
  await page.waitForTimeout(1500); // still held
  check(await starts() === 1, `${name}: holding on restarts again`);
  await page.keyboard.up('Backspace');
}

/** @type {Array<{ name: string, run: (ctx: import('./flows.mjs').FlowContext) => Promise<void> }>} */
export const MOVES_FLOWS = [
  {
    name: 'dodge-jump-bridge-gap',
    async run({ browser, appUrl, log }) {
      await withGame(browser, appUrl, async ({ page }) => {
        await startTimeTrial(page);

        await placeCar(page, 130);
        await page.keyboard.down('d');
        await page.keyboard.press('z', { delay: 40 });
        await page.keyboard.up('d');
        check(await page.locator('#hud-dodge:not(.is-ready)').count() === 1, 'the HUD does not show the dodge recharging');
        await page.waitForTimeout(300);
        const dodge = await seen(page);
        log(`dodge moved the car ${dodge.maxD.toFixed(1)} m`);
        check(dodge.maxD > 5, `dodge moved only ${dodge.maxD} m`);

        await placeCar(page, 130);
        await page.keyboard.press('v', { delay: 60 });
        await page.waitForTimeout(1500);
        const jump = await seen(page);
        log(`jump reached ${jump.maxH.toFixed(2)} m`);
        check(jump.maxH > 3.3 && jump.maxH < 4.3 && !jump.airborne && jump.h === 0, `bad jump: ${JSON.stringify(jump)}`);

        await bridgeAndGap(page, log);
      });
    }
  },
  {
    name: 'bridge-gap-low-fps',
    async run({ browser, appUrl, log }) {
      await withGame(browser, appUrl, async ({ page }) => {
        await startTimeTrial(page);
        await page.evaluate(() => { /** @type {any} */ (window).__frameMs = 80; });
        await bridgeAndGap(page, log);
      });
    }
  },
  {
    name: 'restart-key',
    async run({ browser, appUrl, log }) {
      for (const [name, start] of Object.entries(RACES)) {
        await withGame(browser, appUrl, async ({ page }) => {
          await start(page);
          await restartWithKey(page, name);
          log(`${name}: restarts`);
        });
      }
    }
  }
];
