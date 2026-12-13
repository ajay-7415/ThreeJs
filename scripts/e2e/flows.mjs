/**
 * Smoke flows: each gets a fresh browser context (empty storage) and must end
 * with no console errors. A flow throws on the first failed check.
 */

import { openGame, waitForState, gameStateOf, racePhaseOf, installAutopilot, check, click } from './lib.mjs';

/**
 * @typedef {object} FlowContext
 * @property {import('playwright-core').Browser} browser
 * @property {string} appUrl
 * @property {{ url: string }} board
 * @property {(msg: string) => void} log
 */

/** @param {import('playwright-core').Page} page */
async function pauseAndQuit(page) {
  await page.keyboard.press('Escape');
  await waitForState(page, 'PAUSED', 5000);
  check(await page.locator('#pause-screen').isVisible(), 'pause screen is not visible after Escape');
  await click(page, '#btn-quit-hangar');
}

/** @type {Array<{ name: string, run: (ctx: FlowContext) => Promise<void> }>} */
export const SMOKE_FLOWS = [
  {
    name: 'quick-race-gp',
    async run({ browser, appUrl }) {
      await withGame(browser, appUrl, async ({ page }) => {
        await page.selectOption('#qr-mode', 'GRAND_PRIX');
        await click(page, '#btn-launch');
        await waitForState(page, 'PLAYING', 10000);
        check(await racePhaseOf(page) === 'COUNTDOWN', 'GP did not start with the countdown');
        const rivals = await page.evaluate(() => /** @type {any} */ (window).__cyberdrive.grandPrixGrid.root.visible);
        check(rivals, 'GP grid is not visible');
        await page.waitForFunction(() => /** @type {any} */ (window).__cyberdrive.raceSession.phase === 'RACING', null, { timeout: 10000 });
        await page.waitForTimeout(1500);
        await pauseAndQuit(page);
        await waitForState(page, 'MENU', 5000);
      });
    }
  },
  {
    name: 'career-event',
    async run({ browser, appUrl }) {
      await withGame(browser, appUrl, async ({ page }) => {
        await click(page, '#btn-career');
        await waitForState(page, 'CAREER_HUB', 5000);
        await click(page, '[data-action="race"]');
        await waitForState(page, 'PLAYING', 10000);
        check(await racePhaseOf(page) === 'COUNTDOWN', 'career event did not start with the countdown');
        await page.waitForTimeout(1000);
        await pauseAndQuit(page);
        await waitForState(page, ['MENU', 'CAREER_HUB'], 5000);
      });
    }
  },
  {
    name: 'editor-roundtrip',
    async run({ browser, appUrl }) {
      await withGame(browser, appUrl, async ({ page }) => {
        await click(page, '#btn-editor');
        await waitForState(page, 'TRACK_EDITOR', 5000);
        const status = page.locator('#track-editor .te-status');
        await page.locator('#track-editor').focus();

        // keyboard edit: select point 1, nudge it 3 m right, re-announce
        await page.keyboard.press(']');
        const before = await status.textContent();
        check(/^Point 1: x /.test(before || ''), `no point announcement: ${before}`);
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
        await page.keyboard.press(']');
        await page.keyboard.press('[');
        const after = await status.textContent();
        const x = (t) => Number(/x (-?[\d.]+)/.exec(t || '')?.[1]);
        check(x(after) === x(before) + 3, `point did not move: "${before}" -> "${after}"`);

        // share code out, then back in
        await click(page, '#track-editor [data-action="share"]');
        await click(page, '#track-editor [data-action="export-code"]');
        await page.waitForFunction(() => /** @type {HTMLTextAreaElement|null} */ (document.getElementById('te-share-out'))?.value.length > 10, null, { timeout: 5000 });
        const code = await page.inputValue('#te-share-out');
        await page.fill('#te-share-in', code);
        const importBtn = '#track-editor [data-action="import"]';
        await click(page, importBtn);
        if (await page.locator(importBtn).isVisible()) await click(page, importBtn); // confirm discarding the unsaved edit
        await page.waitForFunction(() => /Imported/.test(document.querySelector('#track-editor .te-status')?.textContent || ''), null, { timeout: 5000 });

        // test drive, pause, back to the editor
        await click(page, '#track-editor [data-action="test-drive"]');
        await waitForState(page, 'PLAYING', 10000);
        const custom = await page.evaluate(() => !!(/** @type {any} */ (window).__cyberdrive.raceSession.config.customTrack));
        check(custom, 'test drive is not on the custom track');
        await page.waitForTimeout(1500);
        await page.keyboard.press('Escape');
        await waitForState(page, 'PAUSED', 5000);
        const label = (await page.textContent('#btn-quit-hangar')) || '';
        check(/EDITOR/.test(label), `quit button should lead back to the editor, says "${label}"`);
        await click(page, '#btn-quit-hangar');
        await waitForState(page, 'TRACK_EDITOR', 5000);
        check(await page.locator('#track-editor').isVisible(), 'editor not visible after the test drive');
      });
    }
  },
  {
    name: 'time-trial-leaderboard',
    async run({ browser, appUrl, board, log }) {
      await withGame(browser, appUrl, async ({ page }) => {
        await page.selectOption('#qr-mode', 'TIME_TRIAL');
        const circuit = await page.evaluate(() => {
          const sel = /** @type {HTMLSelectElement} */ (document.getElementById('qr-circuit'));
          const open = [...sel.options].find((o) => !o.disabled && !/LOCKED/.test(o.textContent || ''));
          return open ? open.value : null;
        });
        check(circuit !== null, 'no unlocked circuit in Quick Race');
        await page.selectOption('#qr-circuit', /** @type {string} */ (circuit));
        await page.selectOption('#qr-laps', '1');
        await installAutopilot(page);
        await click(page, '#btn-launch');
        await waitForState(page, 'PLAYING', 10000);
        await waitForState(page, 'GAMEOVER', 180000);
        const result = await page.evaluate(() => {
          const r = /** @type {any} */ (window).__cyberdrive.raceSession.result;
          return { finished: r.finished, verifiable: r.verifiable, finishMs: r.finishMs, circuitId: r.circuitId };
        });
        log(`finished circuit ${result.circuitId} in ${result.finishMs} ms`);
        check(result.finished && result.verifiable, `run not verifiable: ${JSON.stringify(result)}`);
        check(await page.locator('#debrief-leaderboard').isVisible(), 'debrief leaderboard panel not shown');

        await page.fill('#lb-name', 'E2E Driver');
        await page.press('#lb-name', 'Enter');
        await page.waitForFunction(() => /Verified|rejected|offline|refused/i.test(document.querySelector('#debrief-leaderboard .lb-status')?.textContent || ''), null, { timeout: 15000 });
        const statusText = (await page.textContent('#debrief-leaderboard .lb-status')) || '';
        check(/^Verified /.test(statusText), `submission not verified: ${statusText}`);
        check(await page.locator('#debrief-leaderboard .lb-row.is-you').count() === 1, 'your row is missing from the table');

        // the in-process server really holds the run, at the re-simulated time
        const res = await fetch(`${board.url}/api/v1/leaderboard?circuitId=${result.circuitId}&laps=1`);
        const body = await res.json();
        check(body.entries.length === 1 && body.entries[0].name === 'E2E DRIVER', `server board: ${JSON.stringify(body.entries)}`);
        check(body.entries[0].timeMs === result.finishMs, `server time ${body.entries[0].timeMs} != race time ${result.finishMs}`);
      });
    }
  }
];

/**
 * Run `body` against a fresh game page, close the context, and fail with both the
 * flow's own error and any console errors recorded meanwhile.
 * @param {import('playwright-core').Browser} browser
 * @param {string} appUrl
 * @param {(game: { page: import('playwright-core').Page, errors: string[] }) => Promise<void>} body
 * @param {Parameters<typeof openGame>[2]} [opts]
 */
export async function withGame(browser, appUrl, body, opts) {
  const game = await openGame(browser, appUrl, opts);
  /** @type {string[]} */
  const problems = [];
  try {
    await body(game);
  } catch (err) {
    problems.push(err && err.stack ? String(err.stack).split('\n').slice(0, 3).join('\n') : String(err));
  }
  const state = await gameStateOf(game.page).catch(() => 'closed');
  await game.context.close();
  if (game.errors.length) problems.push(`console errors (state ${state}):\n  ${game.errors.join('\n  ')}`);
  if (problems.length) throw new Error(problems.join('\n'));
}
