// @ts-check
/**
 * CYBERDRIVE 2099 — Race HUD: lap counter, race clock, best lap, start lights
 * and lap / final-lap / finish banners.
 *
 * Builds its own DOM inside the in-game HUD overlay. Text is written at most
 * ten times a second and only when it changes, so the render loop stays cheap.
 */

import { eventBus, Events } from '../core/eventBus.js';
import { formatRaceTime, formatDelta } from '../../shared/raceRules.js';
import { ControlsHint } from './controlsHint.js';

const CLOCK_REFRESH_SECONDS = 0.1;
const BANNER_SECONDS = 2.6;

/**
 * @typedef {object} RaceClockSource
 * @property {string} phase
 * @property {boolean} isLapRace
 * @property {number} elapsedMs
 * @property {number} displayLap
 * @property {number} bestLapMs
 * @property {{ laps: number }} config
 * @property {{ lapMs: number }|null} pb
 */

export class RaceHud {
  /**
   * @param {{ bus?: typeof eventBus, doc?: Document }} [deps]
   */
  constructor(deps = {}) {
    this.bus = deps.bus || eventBus;
    this.doc = deps.doc || (typeof document !== 'undefined' ? document : null);
    /** @type {HTMLElement|null} */ this.panel = null;
    /** @type {HTMLElement|null} */ this.lapRow = null;
    /** @type {HTMLElement|null} */ this.lapVal = null;
    /** @type {HTMLElement|null} */ this.timeVal = null;
    /** @type {HTMLElement|null} */ this.bestVal = null;
    /** @type {HTMLElement|null} */ this.countdown = null;
    /** @type {HTMLElement|null} */ this.banner = null;

    this.controlsHint = new ControlsHint();
    this._clockTimer = 0;
    this._bannerTimer = 0;
    this._countdownHide = 0;
    this._lastBannerFinish = false;
    this._lastLapText = '';
    this._lastTimeText = '';
    this._lastBestText = '';
    /** @type {Array<() => void>} */
    this._subs = [];
  }

  /**
   * @param {HTMLElement|null} [host] defaults to #hud-overlay
   */
  init(host) {
    const doc = this.doc;
    if (!doc) return this;
    const parent = host || doc.getElementById('hud-overlay');
    if (!parent) return this;

    const panel = doc.createElement('div');
    panel.id = 'race-hud';
    panel.className = 'race-hud hidden';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Race timing');

    const cell = (label, cls) => {
      const wrap = doc.createElement('div');
      wrap.className = `race-hud-cell ${cls}`;
      const meta = doc.createElement('span');
      meta.className = 'hud-meta';
      meta.textContent = label;
      const val = doc.createElement('span');
      val.className = 'race-hud-val';
      wrap.append(meta, val);
      panel.appendChild(wrap);
      return { wrap, val };
    };
    const lap = cell('LAP', 'race-hud-lap');
    const time = cell('TIME', 'race-hud-time');
    const best = cell('BEST', 'race-hud-best');
    this.lapRow = lap.wrap;
    this.lapVal = lap.val;
    this.timeVal = time.val;
    this.bestVal = best.val;

    const countdown = doc.createElement('div');
    countdown.id = 'race-countdown';
    countdown.className = 'race-countdown hidden';
    countdown.setAttribute('aria-live', 'assertive');

    const banner = doc.createElement('div');
    banner.id = 'race-banner';
    banner.className = 'race-banner hidden';
    banner.setAttribute('aria-live', 'polite');

    (doc.getElementById('hud-column') || parent).prepend(panel);
    // Safety warnings are above it in the list of messages, news of the race below.
    const news = doc.getElementById('sector-delta-overlay');
    if (news?.parentElement) news.before(banner);
    else (doc.getElementById('hud-messages') || parent).append(banner);
    parent.append(countdown);
    this.panel = panel;
    this.countdown = countdown;
    this.banner = banner;
    this._bind();
    return this;
  }

  _bind() {
    const bus = this.bus;
    this._subs.push(
      bus.on(Events.RACE_SESSION_START, (info) => this._onStart(info)),
      bus.on(Events.RACE_COUNTDOWN, (n) => this._onCountdown(n)),
      bus.on(Events.LAP_COMPLETED, (lapNumber, lapMs, isPb) => {
        this.showBanner(`LAP ${lapNumber}  ${formatRaceTime(lapMs)}${isPb ? '  PERSONAL BEST' : ''}`, isPb ? 'pb' : 'lap');
      }),
      bus.on(Events.FINAL_LAP_TRIGGER, () => this.showBanner('FINAL LAP', 'final')),
      bus.on(Events.RACE_RESULT, (result) => {
        if (this.countdown) this.countdown.classList.add('hidden');
        if (this.panel) this.panel.classList.add('hidden');
        if (result && result.dnf) this.showBanner('DNF', 'dnf');
      })
    );
  }

  /** @param {{ laps: number, personalBestMs?: number }} info */
  _onStart(info) {
    if (!this.panel) return;
    this.panel.classList.remove('hidden');
    if (this.lapRow) this.lapRow.classList.toggle('hidden', !(info && info.laps > 0));
    this._lastLapText = '';
    this._lastTimeText = '';
    this._lastBestText = '';
    this._clockTimer = 0;
    this._showBest(!!(info && info.personalBestMs));
    this._setText('best', info && info.personalBestMs ? formatRaceTime(info.personalBestMs) : '--:--.---');
    if (this.banner) this.banner.classList.add('hidden');
  }

  /** @param {number} n */
  _onCountdown(n) {
    const el = this.countdown;
    if (!el) return;
    el.textContent = n > 0 ? String(n) : 'GO!';
    el.classList.remove('hidden', 'go', 'pulse');
    // Restart the CSS pulse animation for each number.
    void el.offsetWidth;
    el.classList.add(n > 0 ? 'pulse' : 'go');
    if (n === 0) {
      this._countdownHide = BANNER_SECONDS * 0.4;
    }
  }

  /**
   * @param {string} text
   * @param {string} [kind]  lap | final | pb | finish | dnf
   */
  showBanner(text, kind = 'lap') {
    const el = this.banner;
    if (!el) return;
    el.textContent = text;
    el.className = `race-banner banner-${kind}`;
    this._bannerTimer = BANNER_SECONDS;
  }

  /** There is no best lap to show before the first one. @param {boolean} known */
  _showBest(known) {
    this.bestVal?.parentElement?.classList.toggle('hidden', !known);
  }

  /**
   * @param {'lap'|'time'|'best'} which
   * @param {string} text
   */
  _setText(which, text) {
    if (which === 'lap') {
      if (text !== this._lastLapText && this.lapVal) this.lapVal.textContent = text;
      this._lastLapText = text;
    } else if (which === 'time') {
      if (text !== this._lastTimeText && this.timeVal) this.timeVal.textContent = text;
      this._lastTimeText = text;
    } else {
      if (text !== this._lastBestText && this.bestVal) this.bestVal.textContent = text;
      this._lastBestText = text;
    }
  }

  /**
   * Per-frame update from the render loop.
   * @param {number} dt
   * @param {RaceClockSource} session
   */
  update(dt, session) {
    if (this._bannerTimer > 0) {
      this._bannerTimer -= dt;
      if (this._bannerTimer <= 0 && this.banner) this.banner.classList.add('hidden');
    }
    if (this._countdownHide > 0) {
      this._countdownHide -= dt;
      if (this._countdownHide <= 0 && this.countdown) this.countdown.classList.add('hidden');
    }
    if (!this.panel) return;
    this.controlsHint.update(dt, session.phase !== 'COUNTDOWN');

    this._clockTimer -= dt;
    if (this._clockTimer > 0) return;
    this._clockTimer = CLOCK_REFRESH_SECONDS;

    if (session.isLapRace) {
      this._setText('lap', `${session.displayLap}/${session.config.laps}`);
    }
    this._setText('time', formatRaceTime(session.elapsedMs));
    const best = session.bestLapMs;
    if (best > 0) {
      this._showBest(true);
      const pb = session.pb ? session.pb.lapMs : 0;
      this._setText('best', pb > 0 && pb < best ? `${formatRaceTime(best)} (${formatDelta(best - pb)})` : formatRaceTime(best));
    }
    if (session.phase === 'FINISHING' && this._lastBannerFinish !== true) {
      this._lastBannerFinish = true;
      this.showBanner(`FINISH  ${formatRaceTime(session.elapsedMs)}`, 'finish');
    } else if (session.phase !== 'FINISHING') {
      this._lastBannerFinish = false;
    }
  }

  dispose() {
    for (const off of this._subs) off();
    this._subs.length = 0;
    this.panel?.remove();
    this.countdown?.remove();
    this.banner?.remove();
    this.panel = this.countdown = this.banner = null;
  }
}

export const raceHud = new RaceHud();
