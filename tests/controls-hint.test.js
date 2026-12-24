// @vitest-environment jsdom
/** A player who has never raced is told the controls once, with the keys that are bound. */
import './helpers/noCanvas.js';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ControlsHint, HINT_DRIVING_S, controlList, refreshGuideKeys } from '../src/ui/controlsHint.js';
import { inputSystem } from '../src/systems/input.js';
import { saveSystem } from '../src/core/save.js';

const line = () => document.getElementById('hud-controls');
const visible = () => !line().classList.contains('hidden');

beforeEach(() => {
  document.body.innerHTML = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html').body.innerHTML;
  saveSystem.setSetting('controlsSeen', false);
});
afterEach(() => {
  inputSystem.resetBindings();
  vi.unstubAllGlobals();
});

describe('controls in the first race', () => {
  it('shows during the start lights and the first seconds of driving, then never again', () => {
    const hint = new ControlsHint();
    hint.update(60, false);
    expect(visible()).toBe(true);
    expect(line().textContent).toContain('SPACE BOOST');
    hint.update(HINT_DRIVING_S - 1, true);
    expect(visible()).toBe(true);
    hint.update(1, true);
    expect(visible()).toBe(false);
    new ControlsHint().update(0.1, false);
    expect(visible()).toBe(false);
  });

  it('names the controls of the device in use', () => {
    inputSystem.rebind('jump', 'KeyJ');
    expect(controlList('keyboard')).toContainEqual(['J', 'JUMP']);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    new ControlsHint().update(0.1, false);
    expect(line().textContent).toContain('◄ ► STEER');
    expect(line().textContent).not.toContain('ESC');
  });
});

describe('driving guide', () => {
  it('shows the keys the player has bound', () => {
    inputSystem.rebind('boost', 'KeyB');
    refreshGuideKeys();
    expect(document.querySelector('#howtoplay-modal [data-keys="boost"]').textContent).toBe('B');
    expect(document.querySelector('#howtoplay-modal [data-keys="steerLeft steerRight"]').textContent).toBe('A / D');
  });
});
