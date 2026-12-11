// @ts-check
/**
 * CYBERDRIVE 2099 — Licence drill HUD: test name and brief, time left,
 * objective progress and the medal marks. Built when a drill starts and
 * removed when it ends (a LicenceRun observer).
 *
 * Text is rewritten at most ten times a second and only when it changes, so
 * the fixed step stays cheap; gate results and completion are announced
 * through a polite live region (the ticking clock is not).
 */

import { getLicenceTest } from '../career/licenceTests.js';

const REFRESH_SECONDS = 0.1;
const WARN_SECONDS = 5;

/** @typedef {import('../race/licenceRun.js').LicenceRun} LicenceRun */

/**
 * @typedef {Object} LicenceProgressView
 * @property {string} label    e.g. 'GATES'
 * @property {string} value    e.g. '3/6'
 * @property {number} ratio    0..1 for the progress bar
 * @property {string} [detail] secondary line (distance to finish, top speed)
 */

/**
 * Objective progress for the HUD from a running drill.
 * @param {Pick<LicenceRun, 'test'|'distance'|'topSpeed'|'driftSec'|'cleanLandings'|'landings'|'gatesCleared'|'gateIndex'|'targetsDestroyed'>} run
 * @returns {LicenceProgressView}
 */
export function licenceProgressView(run) {
  const o = run.test?.objective || {};
  const clamp01 = (/** @type {number} */ x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
  const metres = (/** @type {number} */ s) => `${Math.max(0, Math.floor(s))}/${o.finishS} M`;
  switch (o.type) {
    case 'gates': {
      const total = Array.isArray(o.gates) ? o.gates.length : 0;
      const missed = run.gateIndex - run.gatesCleared;
      return {
        label: 'GATES',
        value: `${run.gatesCleared}/${total}`,
        ratio: clamp01(run.distance / o.finishS),
        detail: `${missed > 0 ? `${missed} MISSED · ` : ''}FINISH ${metres(run.distance)}`
      };
    }
    case 'distance':
      return {
        label: 'DISTANCE',
        value: metres(run.distance),
        ratio: clamp01(run.distance / o.finishS),
        detail: `TOP SPEED ${Math.floor(run.topSpeed)}/${o.minTopSpeed} M/S${run.topSpeed >= o.minTopSpeed ? ' ✓' : ''}`
      };
    case 'drift':
      return { label: 'DRIFT', value: `${run.driftSec.toFixed(1)}/${o.minDriftSec} S`, ratio: clamp01(run.driftSec / o.minDriftSec) };
    case 'landings':
      return {
        label: 'CLEAN LANDINGS',
        value: `${run.cleanLandings}/${o.requiredLandings}`,
        ratio: clamp01(run.cleanLandings / o.requiredLandings),
        detail: run.landings > run.cleanLandings ? `${run.landings - run.cleanLandings} ROUGH` : undefined
      };
    case 'targets':
      return { label: 'TARGETS', value: `${run.targetsDestroyed}/${o.targetCount}`, ratio: clamp01(run.targetsDestroyed / o.targetCount) };
    default:
      return { label: 'OBJECTIVE', value: '', ratio: 0 };
  }
}

/**
 * Medal marks, e.g. 'GOLD ≤ 15 S · SILVER ≤ 18 S · BRONZE ≤ 24 S'.
 * @param {string} testId
 */
export function medalMarksText(testId) {
  const t = getLicenceTest(testId);
  if (!t) return '';
  const op = t.lowerIsBetter ? '≤' : '≥';
  const unit = t.metric === 'avgLandingPitchRad' ? ' RAD PITCH' : ' S';
  return ['gold', 'silver', 'bronze'].map((m) => `${m.toUpperCase()} ${op} ${t.thresholds[m]}${unit}`).join(' · ');
}

/** @param {number} sec */
export function formatTimeLeft(sec) {
  return `${Math.max(0, sec).toFixed(1)} S`;
}

/** @typedef {import('../race/licenceRun.js').LicenceObserver} LicenceObserver */

/** @implements {LicenceObserver} */
export class LicenceHud {
  /**
   * @param {{ doc?: Document|null, host?: () => HTMLElement|null }} [deps]
   */
  constructor(deps = {}) {
    this.doc = deps.doc === undefined ? (typeof document !== 'undefined' ? document : null) : deps.doc;
    this.host = deps.host || (() => (this.doc ? this.doc.getElementById('hud-overlay') || this.doc.body : null));
    /** @type {HTMLElement|null} */ this.el = null;
    /** @type {HTMLElement|null} */ this.timeEl = null;
    /** @type {HTMLElement|null} */ this.labelEl = null;
    /** @type {HTMLElement|null} */ this.valueEl = null;
    /** @type {HTMLElement|null} */ this.detailEl = null;
    /** @type {HTMLElement|null} */ this.barEl = null;
    /** @type {HTMLElement|null} */ this.fillEl = null;
    /** @type {HTMLElement|null} */ this.announceEl = null;
    this._timer = 0;
    this._lastTime = '';
    this._lastValue = '';
    this._lastDetail = '';
  }

  /** @param {LicenceRun} run */
  onLicenceStart(run) {
    const doc = this.doc;
    const parent = this.host();
    if (!doc || !parent || !run.test) return;
    this._remove();
    const spec = getLicenceTest(run.test.testId);
    const mk = (/** @type {string} */ tag, /** @type {string} */ cls, /** @type {string} */ text = '') => {
      const e = doc.createElement(tag);
      e.className = cls;
      if (text) e.textContent = text;
      return e;
    };
    const el = mk('div', 'licence-hud glass-hud');
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', 'Licence test');
    const name = mk('p', 'licence-hud-name', spec ? `LICENCE // ${spec.name}` : 'LICENCE TEST');
    const brief = mk('p', 'licence-hud-brief', spec ? spec.brief : '');
    const timeRow = mk('div', 'licence-hud-row');
    const timeEl = mk('span', 'licence-hud-time');
    timeRow.append(mk('span', 'hud-meta', 'TIME LEFT'), timeEl);
    const progRow = mk('div', 'licence-hud-row');
    const labelEl = mk('span', 'hud-meta');
    const valueEl = mk('span', 'licence-hud-value');
    progRow.append(labelEl, valueEl);
    const bar = mk('div', 'licence-hud-bar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    const fill = mk('div', 'licence-hud-fill');
    bar.appendChild(fill);
    const detailEl = mk('p', 'licence-hud-detail');
    const medals = mk('p', 'licence-hud-medals', medalMarksText(run.test.testId));
    const announce = mk('p', 'licence-hud-announce');
    announce.setAttribute('role', 'status');
    announce.setAttribute('aria-live', 'polite');
    el.append(name, brief, timeRow, progRow, bar, detailEl, medals, announce);
    parent.appendChild(el);

    this.el = el;
    this.timeEl = timeEl;
    this.labelEl = labelEl;
    this.valueEl = valueEl;
    this.detailEl = detailEl;
    this.barEl = bar;
    this.fillEl = fill;
    this.announceEl = announce;
    this._timer = 0;
    this._lastTime = '';
    this._lastValue = '';
    this._lastDetail = '';
    this.refresh(run);
  }

  /**
   * @param {LicenceRun} run
   * @param {number} dt
   */
  onLicenceStep(run, dt) {
    if (!this.el) return;
    this._timer += dt;
    if (this._timer < REFRESH_SECONDS) return;
    this._timer = 0;
    this.refresh(run);
  }

  /**
   * @param {number} gateIndex
   * @param {boolean} cleared
   * @param {LicenceRun} run
   */
  onLicenceGate(gateIndex, cleared, run) {
    if (this.announceEl) this.announceEl.textContent = `GATE ${gateIndex + 1} ${cleared ? 'CLEARED' : 'MISSED'}`;
    this.refresh(run);
  }

  /**
   * @param {LicenceRun} _run
   * @param {import('../career/licenceTests.js').LicenceEvaluation|null} _evaluation
   */
  onLicenceEnd(_run, _evaluation) {
    this._remove();
  }

  /**
   * Write the clock and progress (only text that changed).
   * @param {LicenceRun} run
   */
  refresh(run) {
    if (!this.el) return;
    const time = formatTimeLeft(run.timeLeft);
    if (time !== this._lastTime && this.timeEl) {
      this._lastTime = time;
      this.timeEl.textContent = time;
      this.el.classList.toggle('is-warning', run.timeLeft <= WARN_SECONDS);
    }
    const p = licenceProgressView(run);
    if (p.value !== this._lastValue) {
      this._lastValue = p.value;
      if (this.labelEl) this.labelEl.textContent = p.label;
      if (this.valueEl) this.valueEl.textContent = p.value;
    }
    const detail = p.detail || '';
    if (detail !== this._lastDetail && this.detailEl) {
      this._lastDetail = detail;
      this.detailEl.textContent = detail;
    }
    const pct = Math.round(p.ratio * 100);
    if (this.fillEl) this.fillEl.style.width = `${pct}%`;
    if (this.barEl) {
      this.barEl.setAttribute('aria-valuenow', String(pct));
      this.barEl.setAttribute('aria-label', `${p.label} ${p.value}`);
    }
  }

  _remove() {
    if (this.el) this.el.remove();
    this.el = null;
    this.timeEl = null;
    this.labelEl = null;
    this.valueEl = null;
    this.detailEl = null;
    this.barEl = null;
    this.fillEl = null;
    this.announceEl = null;
  }
}
