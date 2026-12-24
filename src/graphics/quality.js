// @ts-check
/**
 * CYBERDRIVE 2099 — Render quality: what each tier means, and when to change tier.
 *
 * AdaptiveQuality is pure (no clock, no DOM), so the policy is tested without a GPU.
 */

/**
 * @typedef {Object} QualityTier
 * @property {string} id
 * @property {number} maxDpr       ceiling on the device pixel ratio
 * @property {boolean} bloom       false forces bloom off whatever the player's setting
 * @property {number} bloomScale   bloom buffer size relative to the frame
 * @property {boolean} smoothEdges  edge filter in the final pass
 * @property {number} particles    particle density 0..1
 * @property {number} playerLight  intensity of the light under the car
 */

/** Cheapest first. @type {ReadonlyArray<Readonly<QualityTier>>} */
export const QUALITY_TIERS = Object.freeze([
  { id: 'low', maxDpr: 1.0, bloom: false, bloomScale: 0.5, smoothEdges: false, particles: 0.3, playerLight: 0 },
  { id: 'med', maxDpr: 1.25, bloom: true, bloomScale: 0.5, smoothEdges: true, particles: 0.65, playerLight: 2.2 },
  { id: 'high', maxDpr: 1.75, bloom: true, bloomScale: 0.75, smoothEdges: true, particles: 1.0, playerLight: 2.2 },
  { id: 'ultra', maxDpr: 2.0, bloom: true, bloomScale: 1.0, smoothEdges: true, particles: 1.0, playerLight: 2.2 }
]);

const DEFAULT_TIER_INDEX = 2;

/** @param {unknown} id @returns {number} index into QUALITY_TIERS; unknown ids give the default */
export function tierIndexOf(id) {
  const i = QUALITY_TIERS.findIndex((t) => t.id === id);
  return i >= 0 ? i : DEFAULT_TIER_INDEX;
}

const OVER_BUDGET_MS = 17.5;
/**
 * A 50 Hz screen shows a frame every 20 ms however little there is to draw, which looks just like
 * a GPU that cannot keep up. The two are told apart by trying LOW once: only a busy GPU speeds up.
 */
const TRIAL_S = 1.2;
/** Start of the trial left out of the measurement: resizing the buffers costs a few frames. */
const TRIAL_SETTLE_S = 0.4;
/** LOW must be at least this much faster to show that quality is what costs the time. */
const TRIAL_GAIN = 0.1;
/** Slowest screen believed; anything longer is a slow machine, best left at LOW. */
const MAX_DISPLAY_MS = 1000 / 23;
const DISPLAY_SLACK = 1.06;
/** A frame this much under the screen's budget means the window moved to a faster screen. */
const FASTER_DISPLAY = 0.88;
const HEADROOM_MS = 14.0;
const DOWNGRADE_AFTER_S = 2;
const UPGRADE_AFTER_S = 5;
/** On a 60 Hz display frames never drop below 16.7 ms, so headroom cannot be seen, only tried. */
const FIRST_PROBE_AFTER_S = 20;
const MAX_PROBE_AFTER_S = 320;
/** An upgrade that goes over budget within this time counts as failed. */
const PROBE_TRIAL_S = 10;

/**
 * Lowers the tier when frames stay over budget and raises it again, up to the player's own
 * choice, when there is headroom. Where vsync hides headroom it tries the next tier after a
 * stable spell, and waits twice as long after each try that fails. On a screen slower than 60 Hz
 * the budget becomes that screen's own frame time.
 */
export class AdaptiveQuality {
  /** @param {number} ceiling tier index picked by the player */
  constructor(ceiling) {
    this.frameMs = 16.6;
    this.ceiling = ceiling;
    this.index = ceiling;
    this._overS = 0;
    this._headroomS = 0;
    this._stableS = 0;
    this._probeAfterS = FIRST_PROBE_AFTER_S;
    this._sinceUpgradeS = Infinity;
    this.budgetMs = OVER_BUDGET_MS;
    /** Whether LOW already proved to be faster, so the GPU is the limit and not the screen. */
    this._gpuBound = false;
    /** Tier to return to while a trial runs, else -1. */
    this._trialFrom = -1;
    this._trialRefMs = 0;
    this._trialS = 0;
    this._trialFrames = 0;
    this._trialMeasuredS = 0;
  }

  /** The player picked a tier: start there. @param {number} index */
  setCeiling(index) {
    this.ceiling = index;
    this._change(index - this.index);
    this._probeAfterS = FIRST_PROBE_AFTER_S;
    this._sinceUpgradeS = Infinity;
    this._resetDisplay();
  }

  /** Assume a 60 Hz screen again. */
  _resetDisplay() {
    this.budgetMs = OVER_BUDGET_MS;
    this._gpuBound = false;
    this._trialFrom = -1;
  }

  /**
   * Feed one frame.
   * @param {number} dt seconds
   * @returns {boolean} true when `index` changed
   */
  sample(dt) {
    this.frameMs = this.frameMs * 0.96 + dt * 1000 * 0.04; // ~60 frame average
    this._sinceUpgradeS += dt;
    if (this._trialFrom >= 0) return this._sampleTrial(dt);
    if (this.budgetMs > OVER_BUDGET_MS && this.frameMs < this.budgetMs * FASTER_DISPLAY) this._resetDisplay();

    if (this.frameMs > this.budgetMs) {
      this._headroomS = 0;
      this._stableS = 0;
      this._overS += dt;
      if (this._overS <= DOWNGRADE_AFTER_S || this.index === 0) return false;
      if (!this._gpuBound && this.frameMs <= MAX_DISPLAY_MS) {
        this._trialFrom = this.index;
        this._trialRefMs = this.frameMs;
        this._trialS = this._trialMeasuredS = this._trialFrames = 0;
        this._change(-this.index);
        return true;
      }
      if (this._sinceUpgradeS < PROBE_TRIAL_S) this._probeAfterS = Math.min(MAX_PROBE_AFTER_S, this._probeAfterS * 2);
      this._change(-1);
      return true;
    }

    this._overS = 0;
    if (this.index >= this.ceiling) return false;
    this._stableS += dt;
    this._headroomS = this.frameMs < HEADROOM_MS ? this._headroomS + dt : 0;
    // After a failed try, visible headroom alone is not trusted either: wait out the back-off.
    const wait = this._probeAfterS > FIRST_PROBE_AFTER_S ? this._probeAfterS : UPGRADE_AFTER_S;
    if (this._headroomS <= wait && this._stableS <= this._probeAfterS) return false;
    this._change(1);
    this._sinceUpgradeS = 0;
    return true;
  }

  /** One frame of the trial at LOW. @param {number} dt @returns {boolean} */
  _sampleTrial(dt) {
    this._trialS += dt;
    if (this._trialS > TRIAL_SETTLE_S) {
      this._trialMeasuredS += dt;
      this._trialFrames++;
    }
    if (this._trialS < TRIAL_S || this._trialFrames === 0) return false;

    const from = this._trialFrom;
    this._trialFrom = -1;
    const lowMs = (this._trialMeasuredS / this._trialFrames) * 1000;
    this._gpuBound = lowMs < this._trialRefMs * (1 - TRIAL_GAIN);
    // The average so far mixes two tiers: start it again from what is known.
    this.frameMs = this._gpuBound ? OVER_BUDGET_MS : Math.max(this._trialRefMs, lowMs);
    if (!this._gpuBound) this.budgetMs = Math.max(OVER_BUDGET_MS, this.frameMs * DISPLAY_SLACK);
    this._change(this._gpuBound ? from - 1 : from);
    return this.index !== 0;
  }

  /** @param {number} step */
  _change(step) {
    this.index += step;
    this._overS = 0;
    this._headroomS = 0;
    this._stableS = 0;
  }
}
