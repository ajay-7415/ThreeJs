// @ts-check
/**
 * CYBERDRIVE 2099 — Keyboard focus for the menus that live in index.html.
 *
 * The screens are opened and closed in many places by toggling `.hidden`, so this
 * watches that class: focus moves into the screen that opened, Tab stays inside it,
 * and focus returns to the button that opened it. The career hub, the track editor,
 * the leaderboards and the runtime error panel look after their own focus.
 */

import { inputSystem } from '../systems/input.js';

/** Top-most first. */
const SCREENS = [
  'error-screen', 'augment-draft-modal', 'settings-modal', 'howtoplay-modal', 'achievements-modal',
  'techlab-modal', 'garage-modal', 'pause-screen', 'gameover-screen', 'menu-screen'
];

/**
 * Screens that can open while the player is still holding a driving key. The panel gets the
 * focus and not a button, so a held Space cannot choose something.
 */
const FOCUS_PANEL = new Set(['augment-draft-modal', 'gameover-screen']);

/** Career and track editor shortcuts of the main menu. */
const MENU_SHORTCUTS = new Set(['KeyC', 'KeyT']);

/** @returns {HTMLElement|null} the open screen that is on top */
export function topScreen(doc = document) {
  for (const id of SCREENS) {
    const el = doc.getElementById(id);
    if (el && !el.classList.contains('hidden')) return el;
  }
  return null;
}

/**
 * Controls that can be used right now, in page order.
 * @param {HTMLElement} screen
 * @returns {HTMLElement[]}
 */
export function controlsIn(screen) {
  return /** @type {HTMLElement[]} */ ([...screen.querySelectorAll('button, select, input, textarea')])
    .filter((el) => !(/** @type {HTMLButtonElement} */ (el).disabled) && !el.closest('.hidden, [hidden]'));
}

/**
 * The control a player most likely wants first: the main action, else the first one.
 * @param {HTMLElement} screen
 */
export function mainControl(screen) {
  const list = controlsIn(screen);
  return list.find((el) => el.id === 'btn-launch') // not the BUY button of a locked car
    || list.find((el) => el.classList.contains('primary')) || list[0] || null;
}

export class MenuFocus {
  /** @param {{ doc?: Document }} [deps] */
  constructor(deps = {}) {
    this.doc = deps.doc || document;
    this.top = topScreen(this.doc);
    /** What had the focus when a screen opened. @type {Map<HTMLElement, Element|null>} */
    this.openers = new Map();
    /** @type {MutationObserver|null} */
    this.observer = null;
  }

  init() {
    this.observer = new MutationObserver(() => this._sync());
    for (const id of SCREENS) {
      const el = this.doc.getElementById(id);
      if (el) this.observer.observe(el, { attributes: true, attributeFilter: ['class'] });
    }
    window.addEventListener('keydown', (e) => this._onKey(e), { capture: true });
    return this;
  }

  _sync() {
    const top = topScreen(this.doc);
    const previous = this.top;
    if (top === previous) return;
    this.top = top;

    const opener = previous && previous.classList.contains('hidden') ? this.openers.get(previous) : null;
    if (previous?.classList.contains('hidden')) this.openers.delete(previous);
    if (!top) return;
    if (opener instanceof HTMLElement && top.contains(opener)) {
      opener.focus();
      return;
    }
    if (top.id === 'menu-screen') return; // the start page: nothing to move away from
    this.openers.set(top, this.doc.activeElement);
    if (FOCUS_PANEL.has(top.id)) {
      const panel = /** @type {HTMLElement|null} */ (top.querySelector('.glass-card'));
      if (panel) {
        panel.tabIndex = -1;
        panel.focus();
      }
    } else {
      mainControl(top)?.focus();
    }
  }

  /** @param {KeyboardEvent} e */
  _onKey(e) {
    const top = topScreen(this.doc);
    if (!top || top.id === 'menu-screen' || inputSystem.listeningForAction) return;
    if (MENU_SHORTCUTS.has(e.code)) {
      e.stopImmediatePropagation(); // they belong to the menu behind this screen
      return;
    }
    if (e.key !== 'Tab') return;
    const active = this.doc.activeElement;
    if (active?.closest('#runtime-error-overlay, .lb-overlay')) return;
    const list = controlsIn(top);
    if (list.length === 0) return;
    const at = list.indexOf(/** @type {HTMLElement} */ (active));
    const leaving = e.shiftKey ? at <= 0 : at < 0 || at === list.length - 1;
    // From the panel or from text inside it, the browser finds the next control itself.
    if (!leaving || (at < 0 && !e.shiftKey && top.contains(active))) return;
    e.preventDefault();
    list[e.shiftKey ? list.length - 1 : 0].focus();
  }
}
