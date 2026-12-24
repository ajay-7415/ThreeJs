// @ts-check
/**
 * CYBERDRIVE 2099 — Leaderboard UI.
 *
 * - LeaderboardDebrief: a panel on the debrief after a verifiable Time Trial.
 *   Enter a name, SUBMIT, see the verified time, your ranks, the top 10 and
 *   your row. Offline submissions go to the local board and say so.
 * - LeaderboardsView: a LEADERBOARDS dialog from the hangar, per circuit and
 *   lap count, all-time or this week, with RACE GHOST on every row.
 *
 * A build without a server (client.hasServer is false) shows the player's own times,
 * kept in this browser, and says so instead of talking about a server.
 *
 * All text goes through textContent. Keyboard: Tab/arrows between controls,
 * Enter submits the name, Esc closes the dialog; keys inside these panels do
 * not reach the game's global shortcuts. Status lines are aria-live.
 */

import './leaderboard.css';
import { CONFIG } from '../config/constants.js';
import { CIRCUIT_REGISTRY } from '../track/circuitRegistry.js';
import { formatRaceTime } from '../../shared/raceRules.js';
import { LIMITS, Period } from '../../shared/protocol.js';
import { ApiError } from '../net/apiClient.js';
import { h } from './careerDom.js';

/** @typedef {import('../../shared/protocol.js').LeaderboardEntry} LeaderboardEntry */
/** @typedef {import('../net/apiClient.js').ApiClient} ApiClient */
/** @typedef {{ entries: LeaderboardEntry[], you: LeaderboardEntry|null, total: number, offline: boolean }} BoardData */

const LOCAL_NOTE = 'This version has no online leaderboard. Your times are kept in this browser only and nobody checks them.';

/** @param {number} i */
function shipName(i) {
  return CONFIG.SHIPS[i] ? CONFIG.SHIPS[i].name : '—';
}

/** @param {number} circuitIndex */
export function circuitLabel(circuitIndex) {
  const c = CIRCUIT_REGISTRY[circuitIndex];
  return c ? c.name : `CIRCUIT ${circuitIndex + 1}`;
}

/**
 * Human-readable message for a failed request.
 * @param {unknown} err
 */
export function describeApiError(err) {
  if (err instanceof ApiError) {
    if (err.code === 'RUN_REJECTED') return `Run rejected by the server: ${err.reasons.join('; ') || err.message}`;
    if (err.code === 'NAME_REJECTED') return `Name refused: ${err.message}. Try another name.`;
    if (err.code === 'RATE_LIMITED') return `Too many submissions. ${err.message}`;
    if (err.network) return 'Leaderboard server is offline.';
    return err.message;
  }
  return 'Something went wrong talking to the leaderboard.';
}

/**
 * Leaderboard table: top entries, then your row if it is outside them.
 * @param {Document} doc
 * @param {BoardData} data
 * @param {{ caption: string, ghostButtons?: boolean }} opts
 * @returns {HTMLElement}
 */
export function renderLeaderboardTable(doc, data, opts) {
  if (data.entries.length === 0) {
    return h(doc, 'p', { class: 'lb-empty', text: data.offline ? 'No local times yet on this board.' : 'No times yet. Be the first.' });
  }
  /** @param {LeaderboardEntry} e @param {boolean} [separate] */
  const row = (e, separate = false) => h(doc, 'tr', {
    class: `lb-row${e.isYou ? ' is-you' : ''}${separate ? ' is-separate' : ''}`,
    'aria-current': e.isYou ? 'true' : null,
    'data-entry': e.entryId
  }, [
    h(doc, 'th', { scope: 'row', class: 'lb-rank', text: String(e.rank) }),
    h(doc, 'td', { class: 'lb-name' }, [e.isYou ? h(doc, 'span', { class: 'lb-you', text: '▶ YOU · ' }) : null, e.name]),
    h(doc, 'td', { class: 'lb-time', text: formatRaceTime(e.timeMs) }),
    h(doc, 'td', { class: 'lb-ship', text: shipName(e.shipIndex) }),
    opts.ghostButtons && !data.offline
      ? h(doc, 'td', { class: 'lb-act' }, [
        h(doc, 'button', {
          type: 'button',
          class: 'cyber-btn secondary lb-ghost-btn',
          'data-action': 'ghost',
          'data-entry': e.entryId,
          'aria-label': `Race the ghost of ${e.name}, ${formatRaceTime(e.timeMs)}`,
          text: 'RACE GHOST'
        })
      ])
      : opts.ghostButtons ? h(doc, 'td', { class: 'lb-act' }) : null
  ]);
  const rows = data.entries.map((e) => row(e));
  if (data.you && !data.entries.some((e) => e.entryId === data.you?.entryId)) rows.push(row(data.you, true));
  return h(doc, 'table', { class: 'lb-table' }, [
    h(doc, 'caption', { text: `${opts.caption}${data.total ? ` · ${data.total} ${data.offline ? 'time' : 'driver'}${data.total === 1 ? '' : 's'}` : ''}` }),
    h(doc, 'thead', {}, [h(doc, 'tr', {}, [
      h(doc, 'th', { scope: 'col', text: '#' }),
      h(doc, 'th', { scope: 'col', text: 'DRIVER' }),
      h(doc, 'th', { scope: 'col', text: 'TIME' }),
      h(doc, 'th', { scope: 'col', text: 'CAR' }),
      opts.ghostButtons ? h(doc, 'th', { scope: 'col', text: 'GHOST' }) : null
    ])]),
    h(doc, 'tbody', {}, rows)
  ]);
}

/** Keep keys typed in our panels away from the game's window-level shortcuts. */
function isolateKeys(/** @type {HTMLElement} */ el, /** @type {(e: KeyboardEvent) => void} */ onKey = () => {}) {
  el.addEventListener('keydown', (e) => {
    onKey(e);
    e.stopPropagation();
  });
}

export class LeaderboardDebrief {
  /**
   * @param {{ client: ApiClient, doc?: Document|null }} deps
   */
  constructor(deps) {
    this.client = deps.client;
    this.localOnly = deps.client.hasServer === false;
    this.doc = deps.doc === undefined ? (typeof document !== 'undefined' ? document : null) : deps.doc;
    /** @type {HTMLElement|null} */ this.root = null;
    /** @type {HTMLInputElement|null} */ this.input = null;
    /** @type {HTMLButtonElement|null} */ this.submitBtn = null;
    /** @type {HTMLElement|null} */ this.status = null;
    /** @type {HTMLElement|null} */ this.board = null;
    /** @type {HTMLElement|null} */ this.title = null;
    /** @type {import('../../shared/protocol.js').RunPackage|null} */ this.run = null;
    this.submitted = false;
    this.busy = false;
    /** @type {Promise<void>|null} */ this.pending = null;
  }

  /**
   * Insert the (hidden) panel into the debrief card, after the race result.
   * @param {HTMLElement|null} [host] defaults to .debrief-card
   */
  init(host) {
    const doc = this.doc;
    if (!doc) return this;
    const card = host || /** @type {HTMLElement|null} */ (doc.querySelector('.debrief-card'));
    if (!card) return this;
    const input = /** @type {HTMLInputElement} */ (h(doc, 'input', {
      id: 'lb-name', class: 'lb-name-input', type: 'text', maxlength: LIMITS.NAME_MAX, autocomplete: 'nickname', spellcheck: 'false',
      'aria-describedby': 'lb-name-hint'
    }));
    const submitBtn = /** @type {HTMLButtonElement} */ (h(doc, 'button', { type: 'button', class: 'cyber-btn primary lb-submit', text: this.localOnly ? 'SAVE TIME' : 'SUBMIT TIME' }));
    const status = h(doc, 'p', { class: 'lb-status', role: 'status', 'aria-live': 'polite' });
    const title = h(doc, 'h3', { class: 'lb-title', id: 'lb-debrief-title' });
    const board = h(doc, 'div', { class: 'lb-board' });
    const root = h(doc, 'section', { id: 'debrief-leaderboard', class: 'lb-debrief hidden', 'aria-labelledby': 'lb-debrief-title' }, [
      title,
      h(doc, 'div', { class: 'lb-form' }, [
        h(doc, 'label', { for: 'lb-name', class: 'lb-label', text: 'DRIVER NAME' }),
        input,
        submitBtn
      ]),
      h(doc, 'p', { id: 'lb-name-hint', class: 'lb-hint', text: `${LIMITS.NAME_MIN}-${LIMITS.NAME_MAX} letters, digits, spaces. ${this.localOnly ? LOCAL_NOTE : 'The server re-simulates your run and records the verified time.'}` }),
      status,
      board
    ]);
    const before = card.querySelector('.debrief-chart-container');
    if (before) card.insertBefore(root, before);
    else card.appendChild(root);

    isolateKeys(root, (e) => {
      if (e.key === 'Enter' && e.target === input) {
        e.preventDefault();
        this.submit();
      }
    });
    submitBtn.addEventListener('click', () => this.submit());

    this.root = root;
    this.input = input;
    this.submitBtn = submitBtn;
    this.status = status;
    this.board = board;
    this.title = title;
    return this;
  }

  /**
   * Show the panel for a finished race; hidden unless it is a verifiable Time Trial.
   * @param {any} result     raceSession snapshot
   * @param {import('../../shared/protocol.js').RunPackage|null} run   raceSession.exportRun()
   */
  show(result, run) {
    if (!this.root) return false;
    if (!result || !result.verifiable || !run) {
      this.hide();
      return false;
    }
    this.run = run;
    this.submitted = false;
    this.busy = false;
    const laps = run.setup.laps;
    if (this.title) this.title.textContent = `${this.localOnly ? 'YOUR TIMES' : 'LEADERBOARD'} // ${circuitLabel(run.setup.circuitIndex)} // ${laps} LAP${laps === 1 ? '' : 'S'}`;
    if (this.input) {
      this.input.value = this.client.playerName;
      this.input.disabled = false;
    }
    if (this.submitBtn) {
      this.submitBtn.disabled = false;
      this.submitBtn.textContent = this.localOnly ? 'SAVE TIME' : 'SUBMIT TIME';
    }
    this._status(`Your time ${formatRaceTime(run.finishMs)}. ${this.localOnly ? 'Save it in this browser?' : 'Submit it to the leaderboard?'}`);
    this.board?.replaceChildren();
    this.root.classList.remove('hidden');
    return true;
  }

  hide() {
    this.root?.classList.add('hidden');
    this.run = null;
  }

  /** @param {string} text @param {string} [tone] */
  _status(text, tone = '') {
    if (!this.status) return;
    this.status.textContent = text;
    this.status.className = `lb-status${tone ? ` is-${tone}` : ''}`;
  }

  /** Submit the run (also bound to Enter in the name field). */
  submit() {
    if (!this.run || this.busy || this.submitted || !this.input) return Promise.resolve();
    const name = this.input.value.trim();
    if (name.length < LIMITS.NAME_MIN) {
      this._status(`Enter a name of ${LIMITS.NAME_MIN}-${LIMITS.NAME_MAX} characters.`, 'error');
      this.input.focus();
      return Promise.resolve();
    }
    const run = this.run;
    this.busy = true;
    if (this.submitBtn) this.submitBtn.disabled = true;
    this._status(this.localOnly ? 'Saving…' : 'Verifying your run…');
    this.pending = this._submit(run, name).finally(() => {
      if (this.run !== run) return;
      this.busy = false;
      if (this.submitBtn && !this.submitted) this.submitBtn.disabled = false;
    });
    return this.pending;
  }

  /**
   * The player can finish another race while this waits; the panel then belongs to that run.
   * @param {import('../../shared/protocol.js').RunPackage} run
   * @param {string} name
   */
  async _submit(run, name) {
    try {
      const res = await this.client.submitRun(run, { name });
      this.client.playerName = res.name;
      if (this.run !== run) return;
      this.submitted = true;
      if (this.input) this.input.disabled = true;
      if (this.submitBtn) this.submitBtn.textContent = this.localOnly ? 'SAVED' : 'SUBMITTED';
      const ranks = `#${res.rank.all} all-time · #${res.rank.week} this week${res.personalBest ? ' · ★ NEW BEST' : ''}`;
      if (this.localOnly) this._status(`Saved in this browser. ${formatRaceTime(res.timeMs)} · among your times: ${ranks}`, 'ok');
      else this._status(res.offline
        ? `Server offline: saved to your local board (unverified). ${formatRaceTime(res.timeMs)} · ${ranks}`
        : `Verified ${formatRaceTime(res.timeMs)} · ${ranks}`, res.offline ? 'offline' : 'ok');
      const data = await this.client.leaderboard({ circuitId: res.circuitId, laps: res.laps, period: Period.ALL_TIME, limit: 10 });
      if (this.run === run && this.board && this.doc) {
        this.board.replaceChildren(renderLeaderboardTable(this.doc, data, { caption: this.localOnly ? 'YOUR BEST TIMES · THIS BROWSER' : data.offline ? 'LOCAL BOARD (OFFLINE)' : 'TOP 10 · ALL TIME' }));
      }
    } catch (err) {
      if (this.run !== run) return;
      this._status(describeApiError(err), 'error');
      if (err instanceof ApiError && err.code === 'NAME_REJECTED') this.input?.focus();
    }
  }
}

export class LeaderboardsView {
  /**
   * @param {{ client: ApiClient, doc?: Document|null, onGhostSelected?: (ghost: import('../../shared/ghost.js').GhostPackage) => void, getSelectedGhost?: () => import('../../shared/ghost.js').GhostPackage|null, onClearGhost?: () => void }} deps
   */
  constructor(deps) {
    this.client = deps.client;
    this.localOnly = deps.client.hasServer === false;
    this.doc = deps.doc === undefined ? (typeof document !== 'undefined' ? document : null) : deps.doc;
    this.onGhostSelected = deps.onGhostSelected || (() => {});
    this.getSelectedGhost = deps.getSelectedGhost || (() => null);
    this.onClearGhost = deps.onClearGhost || (() => {});
    /** @type {HTMLElement|null} */ this.overlay = null;
    /** @type {HTMLSelectElement|null} */ this.circuitSel = null;
    /** @type {HTMLSelectElement|null} */ this.lapsSel = null;
    /** @type {HTMLElement|null} */ this.board = null;
    /** @type {HTMLElement|null} */ this.status = null;
    /** @type {HTMLElement|null} */ this.ghostLine = null;
    /** @type {HTMLElement|null} */ this.opener = null;
    /** @type {'all'|'week'} */ this.period = Period.ALL_TIME;
    this._seq = 0;
    this._ghostSeq = 0;
    /** @type {Promise<void>|null} */ this.pending = null;
  }

  /**
   * Add the LEADERBOARDS button to the hangar and build the (hidden) dialog.
   * @param {HTMLElement|null} [buttonRow] defaults to .secondary-btn-row
   */
  init(buttonRow) {
    const doc = this.doc;
    if (!doc) return this;
    const row = buttonRow || /** @type {HTMLElement|null} */ (doc.querySelector('.secondary-btn-row'));
    const open = h(doc, 'button', { type: 'button', id: 'btn-leaderboards', class: 'cyber-btn secondary', 'aria-haspopup': 'dialog', text: this.localOnly ? 'YOUR TIMES' : 'LEADERBOARDS' });
    open.addEventListener('click', () => this.open(open));
    if (row) row.appendChild(open);

    const circuitSel = /** @type {HTMLSelectElement} */ (h(doc, 'select', { id: 'lb-circuit', class: 'cyber-select' }));
    CIRCUIT_REGISTRY.forEach((c) => circuitSel.add(new Option(c.name, c.id)));
    const lapsSel = /** @type {HTMLSelectElement} */ (h(doc, 'select', { id: 'lb-laps', class: 'cyber-select' }));
    for (let n = 1; n <= 5; n++) lapsSel.add(new Option(String(n), String(n)));
    lapsSel.value = '2';
    const tabs = [Period.ALL_TIME, Period.WEEK].map((p) => h(doc, 'button', {
      type: 'button', class: 'cyber-btn secondary lb-tab', 'data-period': p, 'aria-pressed': p === this.period ? 'true' : 'false',
      text: p === Period.ALL_TIME ? 'ALL TIME' : 'THIS WEEK'
    }));
    const status = h(doc, 'p', { class: 'lb-status', role: 'status', 'aria-live': 'polite' });
    const ghostLine = h(doc, 'p', { class: 'lb-ghost-line' });
    const board = h(doc, 'div', { class: 'lb-board' });
    const close = h(doc, 'button', { type: 'button', class: 'close-x-btn lb-close', 'aria-label': this.localOnly ? 'Close your times' : 'Close leaderboards', text: '✕' });

    const dialog = h(doc, 'div', { class: 'glass-card lb-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'lb-dialog-title' }, [
      h(doc, 'div', { class: 'lb-dialog-head' }, [h(doc, 'h2', { id: 'lb-dialog-title', text: `${this.localOnly ? 'YOUR TIMES' : 'LEADERBOARDS'} // TIME TRIAL` }), close]),
      h(doc, 'div', { class: 'lb-controls', role: 'group', 'aria-label': 'Board' }, [
        h(doc, 'label', { for: 'lb-circuit', class: 'lb-label', text: 'CIRCUIT' }), circuitSel,
        h(doc, 'label', { for: 'lb-laps', class: 'lb-label', text: 'LAPS' }), lapsSel,
        h(doc, 'div', { class: 'lb-tabs', role: 'group', 'aria-label': 'Period' }, tabs)
      ]),
      status,
      board,
      ghostLine
    ]);
    const overlay = h(doc, 'div', { class: 'lb-overlay hidden' }, [dialog]);
    doc.body.appendChild(overlay);

    circuitSel.addEventListener('change', () => this.refresh());
    lapsSel.addEventListener('change', () => this.refresh());
    for (const t of tabs) {
      t.addEventListener('click', () => {
        this.period = /** @type {'all'|'week'} */ (t.getAttribute('data-period'));
        for (const x of tabs) x.setAttribute('aria-pressed', x === t ? 'true' : 'false');
        this.refresh();
      });
    }
    close.addEventListener('click', () => this.close());
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) this.close();
      const btn = e.target instanceof Element ? e.target.closest('[data-action]') : null;
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      if (action === 'ghost') this.raceGhost(Number(btn.getAttribute('data-entry')));
      if (action === 'clear-ghost') this.clearGhost();
    });
    isolateKeys(overlay, (e) => this._onKey(e));

    this.overlay = overlay;
    this.circuitSel = circuitSel;
    this.lapsSel = lapsSel;
    this.board = board;
    this.status = status;
    this.ghostLine = ghostLine;
    return this;
  }

  get isOpen() {
    return !!this.overlay && !this.overlay.classList.contains('hidden');
  }

  /** @param {HTMLElement|null} [opener] focus returns here on close */
  open(opener = null) {
    if (!this.overlay) return Promise.resolve();
    this.opener = opener;
    this.overlay.classList.remove('hidden');
    this._renderGhostLine();
    this.circuitSel?.focus();
    return this.refresh();
  }

  close() {
    if (!this.overlay) return;
    this.overlay.classList.add('hidden');
    this.opener?.focus();
  }

  /** @param {KeyboardEvent} e */
  _onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
      return;
    }
    if (e.key !== 'Tab' || !this.overlay) return;
    // keep Tab inside the dialog
    const items = /** @type {HTMLElement[]} */ ([...this.overlay.querySelectorAll('button, select, input')]).filter((x) => !(/** @type {any} */ (x).disabled));
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = this.doc?.activeElement;
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  /** Load the board for the current circuit, laps and period. */
  refresh() {
    if (!this.circuitSel || !this.lapsSel || !this.doc) return Promise.resolve();
    const seq = ++this._seq;
    const circuitId = this.circuitSel.value;
    const laps = Number(this.lapsSel.value);
    const period = this.period;
    this._status('Loading…');
    this.pending = this.client.leaderboard({ circuitId, laps, period, limit: 10 }).then((data) => {
      if (seq !== this._seq || !this.board || !this.doc) return;
      const name = this.circuitSel?.selectedOptions[0]?.textContent || circuitId;
      const caption = `${name} · ${laps} LAP${laps === 1 ? '' : 'S'} · ${period === Period.WEEK ? 'THIS WEEK' : 'ALL TIME'}`;
      this.board.replaceChildren(renderLeaderboardTable(this.doc, data, { caption: data.offline && !this.localOnly ? `${caption} · LOCAL (OFFLINE)` : caption, ghostButtons: !this.localOnly }));
      if (this.localOnly) this._status(LOCAL_NOTE);
      else this._status(data.offline
        ? `Leaderboard server offline: showing your local times only (unverified).${import.meta.env?.DEV ? ' Start it with npm run server.' : ''}`
        : '', data.offline ? 'offline' : '');
    }).catch((err) => {
      if (seq !== this._seq) return;
      this.board?.replaceChildren();
      this._status(describeApiError(err), 'error');
    });
    return this.pending;
  }

  /**
   * Download a leaderboard ghost and race it on its circuit.
   * @param {number} entryId
   */
  async raceGhost(entryId) {
    const seq = ++this._ghostSeq; // only the latest pick counts, whichever download ends first
    this._status('Downloading ghost…');
    try {
      const ghost = await this.client.ghost(entryId);
      if (seq !== this._ghostSeq) return;
      this.onGhostSelected(ghost);
      const laps = ghost.run.setup.laps;
      this._status(`Ghost of ${ghost.name} (${formatRaceTime(ghost.timeMs)}) selected. Start a TIME TRIAL on ${circuitLabel(ghost.run.setup.circuitIndex)}, ${laps} lap${laps === 1 ? '' : 's'}, to race it.`, 'ok');
      this._renderGhostLine();
    } catch (err) {
      if (seq !== this._ghostSeq) return;
      this._status(describeApiError(err), 'error');
    }
  }

  clearGhost() {
    this._ghostSeq++;
    this.onClearGhost();
    this._renderGhostLine();
    this._status('Ghost cleared: Time Trials use your own best again.');
  }

  _renderGhostLine() {
    if (!this.ghostLine || !this.doc) return;
    const g = this.getSelectedGhost();
    this.ghostLine.replaceChildren(...(g
      ? [
        `Racing ghost: ${g.name} ${formatRaceTime(g.timeMs)} on ${circuitLabel(g.run.setup.circuitIndex)} `,
        h(this.doc, 'button', { type: 'button', class: 'cyber-btn secondary lb-clear-ghost', 'data-action': 'clear-ghost', text: 'CLEAR GHOST' })
      ]
      : [this.localOnly ? 'Time Trials race the ghost of your own best run.' : 'Time Trials race your own best ghost unless you pick one here.']));
  }

  /** @param {string} text @param {string} [tone] */
  _status(text, tone = '') {
    if (!this.status) return;
    this.status.textContent = text;
    this.status.className = `lb-status${tone ? ` is-${tone}` : ''}`;
  }
}
