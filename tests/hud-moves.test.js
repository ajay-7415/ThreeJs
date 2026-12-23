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

describe('gap warning', () => {
  it('appears in time, lights up when a jump will clear the gap, and goes away in the air', async () => {
    const { trackSpline } = await import('../src/math/spline3d.js');
    trackSpline.configureCircuit(0, null, [{ type: 'gap', startS: 465, endS: 486 }]);
    const warning = document.getElementById('hud-gap-warning');
    const at = (s, isAirborne = false) => {
      hud.updateGapWarning({ s, forwardVelocity: 60, isAirborne });
      return warning.classList.contains('hidden') ? 'off' : warning.classList.contains('is-now') ? 'now' : 'soon';
    };
    hud.refreshKeyHints();
    expect(warning.textContent).toContain('[V]');
    expect(at(300)).toBe('off');
    expect(at(360)).toBe('soon');
    expect(at(425)).toBe('soon');
    expect(at(435)).toBe('now');
    expect(at(464)).toBe('now');
    expect(at(464, true)).toBe('off');
    expect(at(490)).toBe('off');
    expect(at(360 + trackSpline.lapLength)).toBe('soon');
  });
});
