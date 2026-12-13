import { withGame } from './flows.mjs';
import { click, waitForState } from './lib.mjs';

export const RESILIENCE_FLOWS = [
  {
    name: 'blur-pause-resume',
    async run({ browser, appUrl }) {
      await withGame(browser, appUrl, async ({ page }) => {
        await click(page, '#btn-launch');
        await waitForState(page, 'PLAYING', 10000);
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        await waitForState(page, 'PAUSED', 5000);
        await page.keyboard.press('Escape');
        await waitForState(page, 'PLAYING', 5000);
        await page.keyboard.press('Escape');
        await waitForState(page, 'PAUSED', 5000);
        await click(page, '#btn-quit-hangar');
        await waitForState(page, 'MENU', 5000);
      });
    }
  }
];
