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
 * @property {number} particles    particle density 0..1
 * @property {number} playerLight  intensity of the light under the car
 */

/** Cheapest first. @type {ReadonlyArray<Readonly<QualityTier>>} */
export const QUALITY_TIERS = Object.freeze([
  { id: 'low', maxDpr: 1.0, bloom: false, bloomScale: 0.5, particles: 0.3, playerLight: 0 },
  { id: 'med', maxDpr: 1.25, bloom: true, bloomScale: 0.5, particles: 0.65, playerLight: 2.2 },
  { id: 'high', maxDpr: 1.75, bloom: true, bloomScale: 0.75, particles: 1.0, playerLight: 2.2 },
  { id: 'ultra', maxDpr: 2.0, bloom: true, bloomScale: 1.0, particles: 1.0, playerLight: 2.2 }
]);

const DEFAULT_TIER_INDEX = 2;

/** @param {unknown} id @returns {number} index into QUALITY_TIERS; unknown ids give the default */
export function tierIndexOf(id) {
  const i = QUALITY_TIERS.findIndex((t) => t.id === id);
  return i >= 0 ? i : DEFAULT_TIER_INDEX;
}

const OVER_BUDGET_MS = 17.5;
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
 * stable spell, and waits twice as long after each try that fails.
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
  }

  /** The player picked a tier: start there. @param {number} index */
  setCeiling(index) {
    this.ceiling = index;
    this._change(index - this.index);
    this._probeAfterS = FIRST_PROBE_AFTER_S;
    this._sinceUpgradeS = Infinity;
  }

  /**
   * Feed one frame.
   * @param {number} dt seconds
   * @returns {boolean} true when `index` changed
   */
  sample(dt) {
    this.frameMs = this.frameMs * 0.96 + dt * 1000 * 0.04; // ~60 frame average
    this._sinceUpgradeS += dt;

    if (this.frameMs > OVER_BUDGET_MS) {
      this._headroomS = 0;
      this._stableS = 0;
      this._overS += dt;
      if (this._overS <= DOWNGRADE_AFTER_S || this.index === 0) return false;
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

  /** @param {number} step */
  _change(step) {
    this.index += step;
    this._overS = 0;
    this._headroomS = 0;
    this._stableS = 0;
  }
}
