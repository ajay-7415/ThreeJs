// @ts-check
/**
 * CYBERDRIVE 2099 — Fail-soft runtime error overlay (GEMINI.md §1.1).
 *
 * Uncaught errors and unhandled promise rejections must never silently freeze the
 * game. This module:
 *  - pauses gameplay through a host callback and shows a glass panel explaining
 *    what happened, with RESUME / RETURN TO MENU / COPY REPORT actions;
 *  - de-duplicates repeated errors (a broken per-frame callback would otherwise
 *    raise the same error 60 times a second);
 *  - escalates to a "fatal" panel (reload only) when errors keep coming in a burst,
 *    because resuming would just fail again;
 *  - ignores known-benign browser noise (ResizeObserver loop warnings, extensions);
 *  - keeps a small ring buffer of reports for diagnostics / bug reports.
 *
 * The DOM is built lazily, so the module is safe to import in tests and on pages
 * without the overlay markup.
 */

import { appLifetime } from '../core/lifecycle.js';

/** Errors that browsers raise but that never indicate a game fault. */
const BENIGN_PATTERNS = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i, // cross-origin script with no details (extensions)
  /extension:\/\//i,
  /The play\(\) request was interrupted/i,
  /AbortError/i
];

const BURST_WINDOW_MS = 3000;
const BURST_LIMIT = 6;
const MAX_REPORTS = 20;

/**
 * @typedef {object} ErrorReport
 * @property {string} message
 * @property {string} source     'error' | 'rejection' | 'manual'
 * @property {string} [stack]
 * @property {string} [location]
 * @property {number} count       How many times this exact error was seen.
 * @property {number} firstAt     performance.now() of first occurrence.
 * @property {number} lastAt
 */

/**
 * @typedef {object} ErrorOverlayHost
 * @property {() => boolean} [pauseGame]          Pause gameplay; return true if the game was running.
 * @property {() => void} [resumeGame]
 * @property {() => void} [returnToMenu]
 * @property {() => Record<string, unknown>} [getDiagnostics]  Extra context for COPY REPORT.
 */

/**
 * Normalize anything thrown into a message + stack pair.
 * @param {unknown} value
 * @returns {{ message: string, stack?: string }}
 */
export function describeThrown(value) {
  if (value instanceof Error) {
    return { message: value.message || value.name || 'Error', stack: value.stack };
  }
  if (typeof value === 'string') return { message: value };
  if (value && typeof value === 'object') {
    const anyVal = /** @type {any} */ (value);
    if (typeof anyVal.message === 'string') return { message: anyVal.message, stack: anyVal.stack };
    try {
      return { message: JSON.stringify(value).slice(0, 300) };
    } catch {
      return { message: Object.prototype.toString.call(value) };
    }
  }
  return { message: String(value) };
}

/**
 * @param {string} message
 * @returns {boolean}
 */
export function isBenignError(message) {
  for (let i = 0; i < BENIGN_PATTERNS.length; i++) {
    if (BENIGN_PATTERNS[i].test(message)) return true;
  }
  return false;
}

export class ErrorOverlay {
  constructor() {
    /** @type {ErrorOverlayHost} */
    this.host = {};
    /** @type {ErrorReport[]} */
    this.reports = [];
    /** @type {number[]} */
    this._recentTimes = [];
    this.isFatal = false;
    this.isOpen = false;
    this._installed = false;
    this._pausedByUs = false;

    /** @type {HTMLElement|null} */ this._root = null;
    /** @type {HTMLElement|null} */ this._title = null;
    /** @type {HTMLElement|null} */ this._message = null;
    /** @type {HTMLElement|null} */ this._detail = null;
    /** @type {HTMLButtonElement|null} */ this._btnResume = null;
    /** @type {HTMLButtonElement|null} */ this._btnMenu = null;
    /** @type {HTMLButtonElement|null} */ this._btnCopy = null;
    /** @type {HTMLButtonElement|null} */ this._btnReload = null;
  }

  /**
   * Register global handlers. Safe to call once; later calls only update the host.
   * @param {ErrorOverlayHost} host
   * @param {import('../core/lifecycle.js').Lifetime} [lifetime]
   */
  install(host, lifetime = appLifetime) {
    this.host = host || {};
    if (this._installed || typeof window === 'undefined') return;
    this._installed = true;

    lifetime.listen(window, 'error', (ev) => {
      const e = /** @type {ErrorEvent} */ (ev);
      // Resource load failures (img/script 404) arrive with no `error` object and a target element.
      if (!e.error && e.target && e.target !== window) return;
      const { message, stack } = describeThrown(e.error ?? e.message);
      const location = e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : undefined;
      this.report(message, 'error', stack, location);
    });

    lifetime.listen(window, 'unhandledrejection', (ev) => {
      const e = /** @type {PromiseRejectionEvent} */ (ev);
      const { message, stack } = describeThrown(e.reason);
      this.report(message, 'rejection', stack);
    });

    lifetime.onDispose(() => {
      this._installed = false;
      if (this._root && this._root.parentNode) this._root.parentNode.removeChild(this._root);
      this._root = null;
    });
  }

  /**
   * Record an error and surface it to the player.
   * @param {string} message
   * @param {string} [source]
   * @param {string} [stack]
   * @param {string} [location]
   * @returns {ErrorReport|null} the stored report, or null when ignored as benign
   */
  report(message, source = 'manual', stack, location) {
    if (isBenignError(message)) return null;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();

    console.error(`[ErrorOverlay] ${source}:`, message, stack || '');

    // De-duplicate by message + location
    let rep = this.reports.find((r) => r.message === message && r.location === location);
    if (rep) {
      rep.count++;
      rep.lastAt = now;
    } else {
      rep = { message, source, stack, location, count: 1, firstAt: now, lastAt: now };
      this.reports.push(rep);
      if (this.reports.length > MAX_REPORTS) this.reports.shift();
    }

    // Burst detection -> fatal
    this._recentTimes.push(now);
    while (this._recentTimes.length && now - this._recentTimes[0] > BURST_WINDOW_MS) this._recentTimes.shift();
    if (this._recentTimes.length >= BURST_LIMIT) this.isFatal = true;

    this._present(rep);
    return rep;
  }

  /**
   * @param {ErrorReport} rep
   */
  _present(rep) {
    if (!this.isOpen && this.host.pauseGame) {
      try {
        this._pausedByUs = !!this.host.pauseGame();
      } catch (err) {
        console.error('[ErrorOverlay] pauseGame failed:', err);
      }
    }
    this.isOpen = true;

    if (!this._ensureDom()) return;
    const root = /** @type {HTMLElement} */ (this._root);

    root.classList.remove('hidden');
    root.classList.toggle('is-fatal', this.isFatal);
    if (this._title) {
      this._title.textContent = this.isFatal ? 'SYSTEM FAILURE' : 'SYSTEM FAULT';
      this._title.setAttribute('data-text', this._title.textContent);
    }
    if (this._message) {
      this._message.textContent = this.isFatal
        ? 'Errors keep repeating, so the race cannot continue safely. Reload to restart the systems; your saved progress is kept.'
        : 'Something went wrong and the race was paused. You can try to resume, or go back to the menu.';
    }
    if (this._detail) {
      this._detail.textContent = rep.count > 1 ? `${rep.message}  (×${rep.count})` : rep.message;
    }
    if (this._btnResume) this._btnResume.hidden = this.isFatal;
    if (this._btnMenu) this._btnMenu.hidden = this.isFatal;
    if (this._btnReload) this._btnReload.hidden = !this.isFatal;

    const focusTarget = this.isFatal ? this._btnReload : this._btnResume;
    if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
  }

  /** Close the panel (non-fatal only). */
  dismiss() {
    if (this.isFatal) return;
    this.isOpen = false;
    if (this._root) this._root.classList.add('hidden');
  }

  /** Plain-text report for the clipboard. */
  buildReportText() {
    const lines = ['CYBERDRIVE 2099 error report', `time: ${new Date().toISOString()}`];
    if (typeof navigator !== 'undefined') lines.push(`agent: ${navigator.userAgent}`);
    if (this.host.getDiagnostics) {
      try {
        const diag = this.host.getDiagnostics();
        for (const k of Object.keys(diag)) lines.push(`${k}: ${JSON.stringify(diag[k])}`);
      } catch (err) {
        lines.push(`diagnostics: unavailable (${describeThrown(err).message})`);
      }
    }
    lines.push('');
    for (const r of this.reports) {
      lines.push(`[${r.source}] ${r.message} ×${r.count}${r.location ? ' @ ' + r.location : ''}`);
      if (r.stack) lines.push(r.stack.split('\n').slice(0, 6).join('\n'));
      lines.push('');
    }
    return lines.join('\n');
  }

  /** @returns {boolean} whether the DOM is available */
  _ensureDom() {
    if (this._root) return true;
    if (typeof document === 'undefined' || !document.body) return false;

    const root = document.createElement('div');
    root.id = 'runtime-error-overlay';
    root.className = 'screen-overlay runtime-error-overlay hidden';
    root.setAttribute('role', 'alertdialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'runtime-error-title');
    root.setAttribute('aria-describedby', 'runtime-error-message');

    const card = document.createElement('div');
    card.className = 'glass-card error-card runtime-error-card';

    const title = document.createElement('div');
    title.id = 'runtime-error-title';
    title.className = 'glitch-title';

    const message = document.createElement('p');
    message.id = 'runtime-error-message';

    const detail = document.createElement('code');
    detail.className = 'runtime-error-detail';

    const actions = document.createElement('div');
    actions.className = 'runtime-error-actions';

    const mkBtn = (label, cls) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `cyber-btn ${cls}`;
      b.textContent = label;
      actions.appendChild(b);
      return b;
    };
    const btnResume = mkBtn('RESUME', 'primary');
    const btnMenu = mkBtn('RETURN TO MENU', '');
    const btnReload = mkBtn('RELOAD', 'primary');
    const btnCopy = mkBtn('COPY REPORT', 'outline');

    btnResume.addEventListener('click', () => {
      this.dismiss();
      if (this._pausedByUs && this.host.resumeGame) this.host.resumeGame();
      this._pausedByUs = false;
    });
    btnMenu.addEventListener('click', () => {
      this.dismiss();
      this._pausedByUs = false;
      if (this.host.returnToMenu) this.host.returnToMenu();
    });
    btnReload.addEventListener('click', () => {
      if (typeof location !== 'undefined') location.reload();
    });
    btnCopy.addEventListener('click', () => {
      const text = this.buildReportText();
      const done = () => { btnCopy.textContent = 'COPIED'; };
      const fail = () => { btnCopy.textContent = 'COPY FAILED'; };
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fail);
      } else {
        fail();
      }
      setTimeout(() => { btnCopy.textContent = 'COPY REPORT'; }, 1800);
    });
    root.addEventListener('keydown', (ev) => {
      if (/** @type {KeyboardEvent} */ (ev).key === 'Escape' && !this.isFatal) btnResume.click();
    });

    card.append(title, message, detail, actions);
    root.appendChild(card);
    document.body.appendChild(root);

    this._root = root;
    this._title = title;
    this._message = message;
    this._detail = detail;
    this._btnResume = btnResume;
    this._btnMenu = btnMenu;
    this._btnReload = btnReload;
    this._btnCopy = btnCopy;
    return true;
  }
}

export const errorOverlay = new ErrorOverlay();
