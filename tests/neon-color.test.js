// @vitest-environment jsdom
/**
 * The neon colour picked in the garage is the car's colour: it survives a car change and is
 * shown on every neon part at once. The colours work from the keyboard.
 */

import './helpers/noCanvas.js';
import { FakeAudioContext } from './helpers/fakeAudio.js';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { playerVessel } from '../src/entities/player.js';
import { saveSystem } from '../src/core/save.js';
import { CONFIG } from '../src/config/constants.js';

let menuManager;
let garageUI;
const PINK = CONFIG.GARAGE_PARTS.NEON_COLORS.find((c) => c.hex.toLowerCase() !== '#00ffff');

beforeAll(async () => {
  vi.stubGlobal('AudioContext', FakeAudioContext);
  const html = readFileSync('index.html', 'utf8');
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  ({ menuManager } = await import('../src/ui/menus.js'));
  ({ garageUI } = await import('../src/ui/garageUI.js'));
  garageUI.init();
});
afterAll(() => vi.unstubAllGlobals());

describe('garage neon colour', () => {
  it('is applied to all neon parts and kept when the car changes', () => {
    garageUI.render();
    const swatch = garageUI.neonContainer.querySelector(`button[aria-label="${PINK.name}"]`);
    swatch.focus();
    swatch.click();
    const expected = PINK.hex.toLowerCase();
    const colors = () => {
      const { neonMat, underglowMat, flameMat } = playerVessel.currentHypercar.materials;
      return [neonMat.color, underglowMat.color, flameMat.uniforms.uOuterColor.value].map((c) => `#${c.getHexString()}`);
    };
    expect(colors()).toEqual([expected, expected, expected]);
    expect(document.activeElement.getAttribute('aria-pressed')).toBe('true');

    menuManager.updateHangarShip(1);
    expect(saveSystem.getLoadout().neonColor.toLowerCase()).toBe(expected);
    expect(colors()).toEqual([expected, expected, expected]);
  });
});
