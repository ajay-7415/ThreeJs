// @ts-check
/**
 * CYBERDRIVE 2099 — Short race notices: what the player just did, and medals.
 *
 * Every message of the race shares one place on the screen, #hud-messages. Its children stand
 * in order of urgency and CSS shows only the first one that is not `.hidden`, so a safety
 * warning always wins. These two come last: the newest callout replaces the one before it, and
 * a medal waits until nothing else has been said for a moment. Medals the race never had a calm
 * moment for are still in `earned`, which the results screen lists.
 */

import { eventBus, Events } from '../core/eventBus.js';

const CALLOUT_MS = 1500;
const MEDAL_MS = 3200;
const POLL_MS = 400;
/** This long without another message is calm. */
const CALM_MS = 1200;

/** Game code writes "ROUTE // NAME!"; on screen that is "ROUTE · NAME". @param {string} text */
export function tidy(text) {
  return String(text).replace(/\s*\/\/\s*/g, ' · ').replace(/!+/g, '').trim();
}

export class HudNotices {
  /** @param {{ bus?: typeof eventBus, doc?: Document }} [deps] */
  constructor(deps = {}) {
    const bus = deps.bus || eventBus;
    this.doc = deps.doc || document;
    this.messages = this.doc.getElementById('hud-messages');
    this.callout = this.doc.getElementById('hud-callout');
    this.medal = this.doc.getElementById('hud-achievement-toast');
    this.medalTitle = this.doc.getElementById('ach-toast-title');
    /** Medals of this run, in order. @type {Array<{ title: string, reward: number }>} */
    this.earned = [];
    /** @type {Array<{ title: string, reward: number }>} */
    this.waiting = [];
    this._calmMs = 0;
    /** @type {ReturnType<typeof setTimeout>|undefined} */ this._calloutTimer = undefined;
    /** @type {ReturnType<typeof setTimeout>|undefined} */ this._medalTimer = undefined;
    /** @type {ReturnType<typeof setInterval>|undefined} */ this._poll = undefined;

    bus.on(Events.FLOATING_TEXT, (/** @type {string} */ text) => this.say(tidy(text)));
    // A perfect dodge is a near miss too; its own text follows at once and replaces this one.
    bus.on(Events.GRAZE_TRIGGER, () => this.say('NEAR MISS'));
    bus.on(Events.ACHIEVEMENT_UNLOCKED, (/** @type {{ title: string, reward: number }} */ medal) => {
      this.earned.push(medal);
      this.waiting.push(medal);
      if (this._poll === undefined) this._poll = setInterval(() => this._offerMedal(), POLL_MS);
    });
    bus.on(Events.RACE_SESSION_START, () => this.reset());
  }

  /** @param {string} text */
  say(text) {
    if (!this.callout) return;
    if (this.callout.textContent !== text) this.callout.textContent = text;
    this.callout.classList.remove('hidden');
    clearTimeout(this._calloutTimer);
    this._calloutTimer = setTimeout(() => this.callout?.classList.add('hidden'), CALLOUT_MS);
  }

  reset() {
    this.earned = [];
    this.waiting = [];
    this._calmMs = 0;
    clearTimeout(this._calloutTimer);
    clearTimeout(this._medalTimer);
    clearInterval(this._poll);
    this._poll = undefined;
    this.callout?.classList.add('hidden');
    this.medal?.classList.add('hidden');
  }

  _offerMedal() {
    if (!this.messages || !this.medal) return;
    const paused = !!this.messages.closest('.hidden');
    const busy = [...this.messages.children].some((el) => !el.classList.contains('hidden'));
    this._calmMs = paused || busy ? 0 : this._calmMs + POLL_MS;
    if (this._calmMs < CALM_MS) return;
    this._calmMs = 0;
    const next = this.waiting.shift();
    if (next) {
      if (this.medalTitle) this.medalTitle.textContent = `${next.title} +${next.reward} CR`;
      this.medal.classList.remove('hidden');
      this._medalTimer = setTimeout(() => this.medal?.classList.add('hidden'), MEDAL_MS);
    }
    if (this.waiting.length > 0) return;
    clearInterval(this._poll);
    this._poll = undefined;
  }
}
