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

/** Runs in the page: how colourful the back of the car is, and how much of it is burnt out to white. */
const CAR_COLOURS = `(async () => {
  const { postProcessing: pp } = await import('/src/graphics/postprocessing.js');
  const { renderEngine: r, cameraSystem } = window.__cyberdrive;
  pp.render(r.renderer, r.scene, cameraSystem.camera);
  const k = r.canvas.width / innerWidth;
  const [x, y, w, h] = [innerWidth * 0.39, innerHeight * 0.65, 220, 160];
  const copy = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d');
  copy.drawImage(r.canvas, x * k, y * k, w * k, h * k, 0, 0, w, h);
  const d = copy.getImageData(0, 0, w, h).data;
  let white = 0;
  let saturation = 0;
  for (let i = 0; i < d.length; i += 4) {
    const most = Math.max(d[i], d[i + 1], d[i + 2], 1);
    const least = Math.min(d[i], d[i + 1], d[i + 2]);
    saturation += (most - least) / most;
    if (least > 225) white++;
  }
  return { white: white / (w * h), saturation: saturation / (w * h) };
})()`;

/** Runs in the page: every message at once, then what covers what. The car's back is projected to the screen. */
const HUD_LAYOUT = `(async () => {
  const { playerVessel, cameraSystem } = window.__cyberdrive;
  const messages = [...document.querySelectorAll('#hud-messages > *')];
  for (const el of messages) {
    el.classList.remove('hidden');
    if (!el.textContent.trim()) el.textContent = 'SECTOR 1  +0.123';
  }
  await ${TWO_FRAMES};
  const shown = (el) => el.getClientRects().length > 0;
  const boxes = ['.hud-top-bar > *', '#race-hud', '#btn-race-pause', '.hud-bottom-bar > *', '#hud-messages > *', '.touch-zone']
    .flatMap((q) => [...document.querySelectorAll(q)]).filter(shown)
    .map((el) => ({ name: el.id || el.className, r: el.getBoundingClientRect() }));
  const car = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  const at = cameraSystem.camera.position.clone();
  for (const x of [-1.1, 1.1]) for (const y of [0.2, 1.3]) {
    at.set(x, y, 2.2).applyQuaternion(playerVessel.root.quaternion).add(playerVessel.root.position).project(cameraSystem.camera);
    const px = (at.x + 1) / 2 * innerWidth;
    const py = (1 - at.y) / 2 * innerHeight;
    car.left = Math.min(car.left, px); car.right = Math.max(car.right, px);
    car.top = Math.min(car.top, py); car.bottom = Math.max(car.bottom, py);
  }
  boxes.push({ name: 'the back of the car', r: car });
  const clashes = [];
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
    const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (w > 1 && h > 1) clashes.push(a.name + ' / ' + b.name);
  }));
  return { clashes, messages: messages.filter(shown).length, car };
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
    name: 'hud-layout',
    async run({ browser, appUrl, log }) {
      await withGame(browser, appUrl, async ({ page }) => {
        await page.selectOption('#qr-mode', 'TIME_TRIAL');
        await click(page, '#btn-launch');
        await page.waitForFunction(() => /** @type {any} */ (window).__cyberdrive.raceSession.phase === 'RACING', null, { timeout: 15000 });
        for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390], [667, 375], [390, 844], [360, 640]]) {
          await page.setViewportSize({ width, height });
          await page.waitForTimeout(400); // the camera eases to the new shape
          const { clashes: all, messages } = await page.evaluate(HUD_LAYOUT);
          // Upright, the panels in the sky share the empty space around their text; the car has to be clear.
          const clashes = width < height ? all.filter((c) => c.includes('the back of the car')) : all;
          log(`${width}x${height}: ${messages} messages`);
          check(clashes.length === 0, `${width}x${height}: ${clashes.join(', ')}`);
        }
      });
    }
  },
  {
    name: 'car-colours',
    async run({ browser, appUrl, log }) {
      await withGame(browser, appUrl, async ({ page }) => {
        await page.selectOption('#qr-mode', 'TIME_TRIAL');
        await click(page, '#btn-launch');
        await page.waitForFunction(() => /** @type {any} */ (window).__cyberdrive.raceSession.phase === 'RACING', null, { timeout: 15000 });
        await page.evaluate(() => { /** @type {any} */ (window).__cyberdrive.engine.quality.sample = () => false; });
        for (const tier of ['low', 'med', 'high', 'ultra']) {
          await page.evaluate((t) => /** @type {any} */ (window).__cyberdrive.eventBus.emit('QUALITY_CHANGE', t), tier);
          await page.waitForTimeout(500);
          const { white, saturation } = await page.evaluate(CAR_COLOURS);
          log(`${tier}: ${(white * 100).toFixed(1)} % white, saturation ${saturation.toFixed(2)}`);
          check(white < 0.06 && saturation > 0.38, `the back of the car is washed out at ${tier}`);
        }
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
