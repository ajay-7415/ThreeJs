// @ts-check
/**
 * CYBERDRIVE 2099 — The controls, for players who have not raced yet.
 *
 * - A line in the race HUD during the start lights and the first seconds of the first
 *   race, for the device in use: keyboard, gamepad or touch.
 * - The key names in the driving guide, which follow the player's own bindings.
 */

import { inputSystem } from '../systems/input.js';
import { saveSystem } from '../core/save.js';

/** Seconds of driving until the line goes away for good. */
export const HINT_DRIVING_S = 9;

/** @returns {'touch'|'gamepad'|'keyboard'} */
function currentDevice() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  if (pads && pads[0]) return 'gamepad';
  return window.matchMedia?.('(hover: none) and (pointer: coarse)').matches ? 'touch' : 'keyboard';
}

/**
 * @param {string} device
 * @returns {Array<[string, string]>} control, what it does
 */
export function controlList(device) {
  if (device === 'touch') return [['◄ ►', 'STEER'], ['BOOST', 'GO FASTER'], ['JUMP', 'OVER GAPS'], ['DODGE', 'PAST TRAFFIC']];
  if (device === 'gamepad') return [['LEFT STICK', 'STEER'], ['A', 'BOOST'], ['LT', 'BRAKE'], ['LB', 'JUMP'], ['B', 'DODGE'], ['START', 'PAUSE']];
  const key = (/** @type {string} */ action) => inputSystem.getKeyLabel(inputSystem.bindings[action]);
  return [
    [`${key('steerLeft')} / ${key('steerRight')}`, 'STEER'], [key('boost'), 'BOOST'], [key('brake'), 'BRAKE'],
    [key('jump'), 'JUMP'], [key('dodge'), 'DODGE'], ['ESC', 'PAUSE']
  ];
}

/** Write the bound keys into every `[data-keys]` of the driving guide. */
export function refreshGuideKeys(doc = document) {
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (doc.querySelectorAll('[data-keys]'))) {
    el.textContent = (el.dataset.keys || '').split(' ').map((a) => inputSystem.getKeyLabel(inputSystem.bindings[a])).join(' / ');
  }
}

export class ControlsHint {
  constructor() {
    this._shown = false;
    this._driven = 0;
  }

  /**
   * @param {number} dt seconds
   * @param {boolean} driving false while the start lights hold the car
   */
  update(dt, driving) {
    if (saveSystem.getSetting('controlsSeen')) return;
    const el = document.getElementById('hud-controls');
    if (!el) return;
    if (!this._shown) {
      this._shown = true;
      el.replaceChildren(...controlList(currentDevice()).map(([control, meaning]) => {
        const item = document.createElement('span');
        const name = document.createElement('kbd');
        name.textContent = control;
        item.append(name, ` ${meaning}`);
        return item;
      }));
      el.classList.remove('hidden');
    }
    if (driving) this._driven += dt;
    if (this._driven < HINT_DRIVING_S) return;
    el.classList.add('hidden');
    this._shown = false;
    saveSystem.setSetting('controlsSeen', true);
  }
}
