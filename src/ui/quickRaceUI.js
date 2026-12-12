// @ts-check
/**
 * CYBERDRIVE 2099 — Quick Race setup in the hangar: mode, circuit and laps.
 *
 * Native <select> controls (keyboard, screen-reader and gamepad-cursor friendly).
 * The choice is remembered between visits and pushed into the race session; the
 * launch button label follows the selected mode.
 */

import { GAME_MODE_SPECS } from '../modes/gameModes.js';
import { GameModeId } from '../config/constants.js';
import { CIRCUIT_REGISTRY } from '../track/circuitRegistry.js';
import { formatRaceTime } from '../../shared/raceRules.js';
import { normalizeRaceConfig, MAX_RACE_LAPS } from '../race/raceSession.js';

export const QUICK_RACE_STORAGE_KEY = 'cyberdrive_quick_race';

const LAUNCH_LABELS = {
  [GameModeId.GRAND_PRIX]: 'START GRAND PRIX',
  [GameModeId.OVERDRIVE_ENDLESS]: 'START OVERDRIVE RUN',
  [GameModeId.BOSS_GAUNTLET]: 'ENTER BOSS GAUNTLET',
  [GameModeId.TIME_TRIAL]: 'START TIME TRIAL'
};

/**
 * @typedef {object} QuickRaceTarget
 * @property {(raw: any) => import('../race/raceSession.js').RaceConfig} configure
 * @property {{ get(modeId: string, circuitId: string): { lapMs: number }|null }} pbStore
 */

export class QuickRaceUI {
  /**
   * @param {QuickRaceTarget} session
   * @param {{ doc?: Document, storage?: Storage|null, isCircuitLocked?: (circuitId: string) => boolean }} [deps]
   */
  constructor(session, deps = {}) {
    this.session = session;
    this.doc = deps.doc || (typeof document !== 'undefined' ? document : null);
    this.storage = deps.storage === undefined ? safeStorage() : deps.storage;
    this.isCircuitLocked = deps.isCircuitLocked || (() => false);
    /** @type {HTMLSelectElement|null} */ this.modeSel = null;
    /** @type {HTMLSelectElement|null} */ this.circuitSel = null;
    /** @type {HTMLSelectElement|null} */ this.lapsSel = null;
    /** @type {HTMLElement|null} */ this.lapsWrap = null;
    /** @type {HTMLElement|null} */ this.subtitle = null;
    /** @type {HTMLElement|null} */ this.launchText = null;
    this.config = normalizeRaceConfig(this._load());
    if (/** @type {any} */ (GAME_MODE_SPECS[this.config.modeId]).hidden) this.config = normalizeRaceConfig({});
  }

  _load() {
    try {
      const text = this.storage?.getItem(QUICK_RACE_STORAGE_KEY);
      return text ? JSON.parse(text) : {};
    } catch {
      return {};
    }
  }

  _save() {
    try {
      const { modeId, circuitIndex, laps } = this.config;
      this.storage?.setItem(QUICK_RACE_STORAGE_KEY, JSON.stringify({ modeId, circuitIndex, laps }));
    } catch {
      // storage full or disabled: the choice still applies to this session
    }
  }

  /**
   * Build the controls just above the hangar action buttons.
   * @param {HTMLElement|null} [host] element to insert before (defaults to .hangar-actions)
   */
  init(host) {
    const doc = this.doc;
    if (!doc) {
      this.session.configure(this.config);
      return this;
    }
    const anchor = host || /** @type {HTMLElement|null} */ (doc.querySelector('.hangar-actions'));
    const row = doc.createElement('div');
    row.className = 'quick-race-row';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Race setup');

    const field = (labelText, id) => {
      const label = doc.createElement('label');
      label.className = 'quick-race-field';
      label.htmlFor = id;
      const span = doc.createElement('span');
      span.className = 'custom-label';
      span.textContent = labelText;
      const select = doc.createElement('select');
      select.id = id;
      select.className = 'cyber-select';
      label.append(span, select);
      row.appendChild(label);
      return { label, select };
    };

    const mode = field('MODE', 'qr-mode');
    for (const spec of Object.values(GAME_MODE_SPECS)) {
      if (/** @type {any} */ (spec).hidden) continue;
      mode.select.add(new Option(spec.name, spec.id));
    }
    const circuit = field('CIRCUIT', 'qr-circuit');
    CIRCUIT_REGISTRY.forEach((c, i) => {
      const opt = new Option(c.name, String(i));
      if (this.isCircuitLocked(c.id)) {
        opt.disabled = true;
        opt.textContent = `${c.name} [LOCKED]`;
      }
      circuit.select.add(opt);
    });
    const laps = field('LAPS', 'qr-laps');
    for (let n = 1; n <= MAX_RACE_LAPS; n++) laps.select.add(new Option(String(n), String(n)));

    const seed = anchor?.querySelector('.seed-config-row');
    if (seed) row.appendChild(seed);

    const subtitle = doc.createElement('div');
    subtitle.className = 'quick-race-subtitle';
    subtitle.setAttribute('aria-live', 'polite');

    if (anchor && anchor.parentElement) {
      anchor.parentElement.insertBefore(row, anchor);
      anchor.parentElement.insertBefore(subtitle, anchor);
    }

    this.modeSel = mode.select;
    this.circuitSel = circuit.select;
    this.lapsSel = laps.select;
    this.lapsWrap = laps.label;
    this.subtitle = subtitle;
    this.launchText = /** @type {HTMLElement|null} */ (doc.querySelector('#btn-launch .btn-text'));

    const onChange = () => this._readControls();
    for (const sel of [mode.select, circuit.select, laps.select]) {
      sel.addEventListener('change', onChange);
      // Keep Space/Enter on a focused control from launching the race.
      sel.addEventListener('keydown', (e) => e.stopPropagation());
    }
    this._writeControls();
    this.session.configure(this.config);
    return this;
  }

  _readControls() {
    if (!this.modeSel || !this.circuitSel || !this.lapsSel) return;
    const modeId = this.modeSel.value;
    const prevMode = this.config.modeId;
    this.config = normalizeRaceConfig({
      modeId,
      circuitIndex: Number(this.circuitSel.value),
      // switching mode resets laps to that mode's default
      laps: modeId === prevMode ? Number(this.lapsSel.value) : undefined
    });
    this._writeControls();
    this.session.configure(this.config);
    this._save();
  }

  _writeControls() {
    const cfg = this.config;
    const spec = GAME_MODE_SPECS[cfg.modeId];
    if (this.modeSel) this.modeSel.value = cfg.modeId;
    if (this.circuitSel) {
      const opt = this.circuitSel.options[cfg.circuitIndex];
      if (opt && opt.disabled) {
        cfg.circuitIndex = 0;
      }
      this.circuitSel.value = String(cfg.circuitIndex);
    }
    if (this.lapsSel) this.lapsSel.value = String(Math.max(1, cfg.laps));
    if (this.lapsWrap) this.lapsWrap.classList.toggle('hidden', !spec.hasLaps);
    if (this.subtitle) {
      const circuit = CIRCUIT_REGISTRY[cfg.circuitIndex];
      const pb = spec.hasLaps ? this.session.pbStore.get(cfg.modeId, circuit.id) : null;
      const description = cfg.modeId === GameModeId.GRAND_PRIX
        ? '12 cars · ' + cfg.laps + (cfg.laps === 1 ? ' lap' : ' laps') + ' · Championship points'
        : spec.subtitle.split(' // ').join(' · ');
      this.subtitle.textContent = pb ? description + ' · PB ' + formatRaceTime(pb.lapMs) : description;
    }
    if (this.launchText) this.launchText.textContent = LAUNCH_LABELS[cfg.modeId] || 'START RACE';
  }

  /**
   * Back in the hangar: refresh PB text and make the hangar choice the next race again
   * (a career event or licence drill may have configured the session meanwhile).
   */
  refresh() {
    // Circuits can be unlocked during a session (career purchases): re-evaluate locks.
    if (this.circuitSel) {
      CIRCUIT_REGISTRY.forEach((c, i) => {
        const opt = this.circuitSel?.options[i];
        if (!opt) return;
        const locked = this.isCircuitLocked(c.id);
        opt.disabled = locked;
        opt.textContent = locked ? `${c.name} [LOCKED]` : c.name;
      });
    }
    this._writeControls();
    this.session.configure(this.config);
  }
}

/** @returns {Storage|null} */
function safeStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}
