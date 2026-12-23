/**
 * Graphics flows: things only a real GPU context can show. Buffer sizes per quality tier,
 * GPU memory over many car changes, the photo mode picture, and a lost context.
 */

import { withGame } from './flows.mjs';
import { check, click, waitForState } from './lib.mjs';

/** Runs in the page: wait until two more frames were drawn. */
const TWO_FRAMES = 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))';

/** Runs in the page: sizes of the buffers the frame is drawn into. */
const BUFFERS = `(async () => {
  const { postProcessing: pp } = await import('/src/graphics/postprocessing.js');
  return { frame: pp.composer.renderTarget1.width, bloom: pp.bloomPass.renderTargetBright.width, filter: pp.warpPass.material.uniforms.uFilterMode.value };
})()`;

/** @type {Array<{ name: string, run: (ctx: import('./flows.mjs').FlowContext) => Promise<void> }>} */
export const GRAPHICS_FLOWS = [
  {
    name: 'quality-tiers',
    async run({ browser, appUrl, log }) {
      await withGame(browser, appUrl, async ({ page }) => {
        /** @type {Record<string, { frame: number, bloom: number }>} */
        const sizes = {};
        for (const tier of ['ultra', 'high', 'med', 'low']) {
          await page.evaluate((t) => /** @type {any} */ (window).__cyberdrive.eventBus.emit('QUALITY_CHANGE', t), tier);
          sizes[tier] = await page.evaluate(BUFFERS);
        }
        log(`buffer widths ${JSON.stringify(sizes)}`);
        check(sizes.ultra.bloom === 640, `ULTRA bloom should start at half of 1280, is ${sizes.ultra.bloom}`);
        check(sizes.high.bloom === 480 && sizes.med.bloom === 320, 'HIGH and MED do not shrink the bloom buffers');
      });
    }
  },
  {
    name: 'car-switch-memory',
    async run({ browser, appUrl, log }) {
      await withGame(browser, appUrl, async ({ page }) => {
        const geometriesAfterAllCars = () => page.evaluate(async (frames) => {
          const { playerVessel, renderEngine } = /** @type {any} */ (window).__cyberdrive;
          for (let i = 7; i >= 0; i--) {
            playerVessel.setShip(i);
            await (0, eval)(frames);
          }
          return renderEngine.renderer.info.memory.geometries;
        }, TWO_FRAMES);
        const first = await geometriesAfterAllCars();
        const second = await geometriesAfterAllCars();
        log(`GPU geometries after 8 car changes: ${first}, after 16: ${second}`);
        check(second === first, `changing cars leaks ${second - first} geometries per 8 changes`);
      });
    }
  },
  {
    name: 'weapon-keys-and-photo',
    async run({ browser, appUrl, log }) {
      await withGame(browser, appUrl, async ({ page }) => {
        await click(page, '#btn-launch');
        await waitForState(page, 'PLAYING', 10000);
        await page.waitForFunction(() => /** @type {any} */ (window).__cyberdrive.raceSession.phase === 'RACING', null, { timeout: 10000 });
        // withGame fails on any console error: the event bus reports handler exceptions there
        for (const key of ['2', '3', '1', 'x']) await page.keyboard.press(key);

        await page.keyboard.press('p');
        const download = page.waitForEvent('download', { timeout: 10000 });
        await click(page, '#btn-photo-capture');
        const stream = await (await download).createReadStream();
        const chunks = [];
        for await (const c of stream) chunks.push(c);
        const lit = await page.evaluate(async (b64) => {
          const img = new Image();
          img.src = `data:image/png;base64,${b64}`;
          await img.decode();
          const canvas = document.createElement('canvas');
          canvas.width = 64;
          canvas.height = 40;
          const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
          ctx.drawImage(img, 0, 0, 64, 40);
          const d = ctx.getImageData(0, 0, 64, 40).data;
          let n = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 12) n++;
          return n;
        }, Buffer.concat(chunks).toString('base64'));
        log(`snapshot: ${lit} of 2560 sampled pixels are lit`);
        check(lit > 200, 'the saved snapshot is black');
      });
    }
  },
  {
    name: 'context-loss',
    async run({ browser, appUrl }) {
      await withGame(browser, appUrl, async ({ page }) => {
        await page.evaluate(async () => {
          const { eventBus } = /** @type {any} */ (window).__cyberdrive;
          eventBus.emit('QUALITY_CHANGE', 'med');
          (await import(/* @vite-ignore */ `${'/src/graphics/postprocessing.js'}`)).postProcessing.setFilterMode(1);
        });
        const before = await page.evaluate(BUFFERS);
        await page.evaluate(async () => {
          const { renderEngine } = /** @type {any} */ (window).__cyberdrive;
          const ext = renderEngine.renderer.getContext().getExtension('WEBGL_lose_context');
          const restored = new Promise((r) => renderEngine.canvas.addEventListener('webglcontextrestored', r, { once: true }));
          ext.loseContext();
          await new Promise((r) => setTimeout(r, 200));
          ext.restoreContext();
          await restored;
        });
        await page.evaluate(TWO_FRAMES);
        const after = await page.evaluate(BUFFERS);
        check(JSON.stringify(after) === JSON.stringify(before), `quality changed over a context loss: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
        check(await page.locator('#error-screen').isHidden(), 'the error screen stays after the context is back');
        await click(page, '#btn-launch');
        await waitForState(page, 'PLAYING', 10000);
      });
    }
  }
];
