// @vitest-environment jsdom
/** HUD readouts for the driving moves. */
import './helpers/noCanvas.js';
import { beforeAll, describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { inputSystem } from '../src/systems/input.js';

let hud;
beforeAll(async () => {
  document.body.innerHTML = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html').body.innerHTML;
  hud = (await import('../src/ui/hud.js')).cockpitHUD;
});

describe('dodge gauge', () => {
  it('fills while recharging and marks the moment it is ready, on the touch button too', () => {
    const gauge = document.getElementById('hud-dodge');
    const touch = document.getElementById('touch-dodge-btn');
    hud.updateDodge(0.5);
    expect(document.getElementById('hud-dodge-fill').style.transform).toBe('scaleX(0.5)');
    expect(gauge.classList.contains('is-ready')).toBe(false);
    expect(touch.classList.contains('is-charging')).toBe(true);
    hud.updateDodge(1);
    expect(gauge.classList.contains('is-ready')).toBe(true);
    expect(touch.classList.contains('is-charging')).toBe(false);
  });

  it('names the key the player has bound', () => {
    inputSystem.rebind('dodge', 'KeyJ');
    hud.refreshKeyHints();
    expect(document.getElementById('hud-dodge-label').textContent).toBe('DODGE [J]');
    inputSystem.resetBindings();
  });
});
