// @ts-check
/**
 * CYBERDRIVE 2099 — Menus with a gamepad: D-pad or stick moves, A selects, B goes back,
 * left and right change a slider or a list, Start pauses and resumes the race.
 *
 * Runs its own frame loop, only while a gamepad is connected. It never touches the driving
 * controls (systems/input.js polls those), and the career hub reads the gamepad itself.
 */

import { gameState, GameState } from '../core/state.js';
import { eventBus, Events } from '../core/eventBus.js';
import { inputSystem } from '../systems/input.js';
import { GamepadNavigator } from './careerHubController.js';
import { controlsIn, mainControl, topScreen } from './menuFocus.js';

const START = 9;
const LEFT = 14;
const RIGHT = 15;
const STICK_THRESHOLD = 0.55;

/** Screens that are built at run time, top-most first. */
const RUNTIME_SCREENS = ['#runtime-error-overlay', '.lb-overlay', '.te-dialog', '#track-editor'];
const BACK_BUTTONS = '.close-x-btn, [data-action="close-dialog"], [data-action="exit"]';

/** @typedef {{ buttons: ReadonlyArray<{ pressed: boolean }>, axes: ReadonlyArray<number> }} Pad */

/** @returns {Pad|null} */
function firstPad() {
  const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
  for (const pad of pads) if (pad) return pad;
  return null;
}

export class MenuGamepad {
  /** @param {{ doc?: Document, getPad?: () => Pad|null }} [deps] */
  constructor(deps = {}) {
    this.doc = deps.doc || document;
    this.getPad = deps.getPad || firstPad;
    this.navigator = new GamepadNavigator();
    this._running = false;
    this._primed = false;
    this._startDown = false;
    /** Where the focus was, for when the focused control is replaced or disabled. */
    this._lastIndex = -1;
    /** @type {HTMLElement|null} */
    this._lastScreen = null;
  }

  init() {
    window.addEventListener('gamepadconnected', () => this._run());
    // The focus ring of the browser depends on the last input device; ours does not.
    window.addEventListener('pointerdown', () => this.doc.body.classList.remove('gamepad-nav'), { capture: true });
    if (this.getPad()) this._run();
    return this;
  }

  _run() {
    if (this._running) return;
    this._running = true;
    this._primed = false;
    let last = performance.now();
    const frame = (/** @type {number} */ now) => {
      const pad = this.getPad();
      if (!pad) {
        this._running = false;
        return;
      }
      this.poll(pad, Math.max(0, now - last) / 1000);
      last = now;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /** @returns {HTMLElement|null} */
  _screen() {
    for (const selector of RUNTIME_SCREENS) {
      const el = /** @type {HTMLElement|null} */ (this.doc.querySelector(selector));
      if (el && !el.classList.contains('hidden')) return el;
    }
    return topScreen(this.doc);
  }

  /**
   * @param {Pad} pad
   * @param {number} dt seconds
   */
  poll(pad, dt) {
    // Always read, also while driving: a button held from the race is not a press in the menu.
    const action = this.navigator.next(pad, dt);
    const start = !!pad.buttons[START]?.pressed;
    const startPressed = start && !this._startDown;
    this._startDown = start;
    if (!this._primed) {
      this._primed = true; // the press that made the browser report the gamepad
      return;
    }

    const screen = this._screen();
    if (startPressed && (gameState.is(GameState.PLAYING) || (gameState.is(GameState.PAUSED) && screen?.id === 'pause-screen'))) {
      eventBus.emit(Events.TOGGLE_PAUSE);
      return;
    }
    if (action === null || !screen || gameState.is(GameState.PLAYING)) return;
    if (gameState.is(GameState.CAREER_HUB) && screen.id !== 'runtime-error-overlay') return;

    this.doc.body.classList.add('gamepad-nav');
    if (inputSystem.listeningForAction) {
      if (action === 'back') inputSystem.handleRebindKey('Escape'); // keys come from the keyboard
      return;
    }
    if (action === 'activate') this._activate(screen);
    else if (action === 'back') /** @type {HTMLElement|null} */ (screen.querySelector(BACK_BUTTONS))?.click();
    else this._move(screen, action === 'next' || action === 'nextSection' ? 1 : -1, pad);
  }

  /** @param {HTMLElement} screen */
  _activate(screen) {
    const el = /** @type {HTMLElement} */ (this.doc.activeElement);
    if (!controlsIn(screen).includes(el)) mainControl(screen)?.focus(); // show what A will do first
    else if (el instanceof HTMLSelectElement) this._adjust(el, 1);
    else el.click();
  }

  /**
   * @param {HTMLElement} screen
   * @param {number} dir
   * @param {Pad} pad
   */
  _move(screen, dir, pad) {
    const el = this.doc.activeElement;
    const sideways = !!pad.buttons[LEFT]?.pressed || !!pad.buttons[RIGHT]?.pressed || Math.abs(pad.axes[0] || 0) > STICK_THRESHOLD;
    const list = controlsIn(screen);
    const at = list.indexOf(/** @type {HTMLElement} */ (el));
    if (at >= 0 && sideways && this._adjust(/** @type {HTMLElement} */ (el), dir)) return;
    if (list.length === 0) return;

    /** @type {HTMLElement|null} */
    let next;
    if (at >= 0) next = list[(at + dir + list.length) % list.length];
    else if (this._lastScreen === screen && this._lastIndex >= 0) next = list[Math.min(this._lastIndex, list.length - 1)];
    else next = mainControl(screen);
    if (!next) return;
    next.focus();
    this._lastScreen = screen;
    this._lastIndex = list.indexOf(next);
  }

  /**
   * Change a slider or a list by one step.
   * @param {HTMLElement} el
   * @param {number} dir
   * @returns {boolean} false when it is neither
   */
  _adjust(el, dir) {
    if (el instanceof HTMLSelectElement) {
      const count = el.options.length;
      for (let i = 1; i < count; i++) {
        const index = (el.selectedIndex + dir * i + count * i) % count;
        if (el.options[index].disabled) continue;
        el.selectedIndex = index;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        break;
      }
      return true;
    }
    if (el instanceof HTMLInputElement && el.type === 'range') {
      const span = (Number(el.max) || 100) - (Number(el.min) || 0);
      const step = Math.max(Number(el.step) || 1, Math.round(span / 20));
      el.value = String(Number(el.value) + dir * step);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    return false;
  }
}
