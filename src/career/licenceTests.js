// @ts-check
/**
 * CYBERDRIVE 2099 — Licence Tests (career onboarding).
 * GEMINI.md §6 "first-time-user onboarding takes ≤30 seconds": five short
 * tests (steer, boost, drift, air control, weapons), each with a time limit
 * of 30 s or less. Each test gives an objective spec plus a pure pass/fail
 * evaluator that reads telemetry samples, and bronze/silver/gold thresholds.
 *
 * Telemetry samples extend the ghost recorder's track-space frame
 * (t, s, d, h, roll, pitch, yaw, speed) with a few state flags.
 */

import { WeaponId } from '../config/constants.js';
import { deepFreeze, isPlainObject, toNum } from './careerUtil.js';

/** @typedef {'bronze'|'silver'|'gold'} Medal */

/**
 * One telemetry frame recorded during a licence test.
 * @typedef {Object} TelemetrySample
 * @property {number} t                 Seconds since the test started.
 * @property {number} [s]               Track distance along the spline (m).
 * @property {number} [d]               Lateral offset from the centre line (m).
 * @property {number} [speed]           Speed (m/s).
 * @property {number} [pitch]           Body pitch (rad).
 * @property {boolean} [boosting]
 * @property {boolean} [drifting]
 * @property {boolean} [airborne]
 * @property {number} [targetsDestroyed] Cumulative targets destroyed.
 */

/**
 * @typedef {Object} LicenceGate
 * @property {number} s          Track distance of the gate (m).
 * @property {number} d          Lateral centre of the gate (m).
 * @property {number} halfWidth  Half the gate opening (m).
 */

/**
 * @typedef {{ type: 'gates', gates: LicenceGate[], finishS: number }
 *   | { type: 'distance', finishS: number, minTopSpeed: number }
 *   | { type: 'drift', minDriftSec: number }
 *   | { type: 'landings', requiredLandings: number, maxLandingPitch: number }
 *   | { type: 'targets', targetCount: number, weaponId: string }} LicenceObjective
 */

/**
 * @typedef {Object} LicenceTestSpec
 * @property {string} id
 * @property {string} name
 * @property {string} brief             One-line instruction shown before the test.
 * @property {string} circuitId          Circuit the test runs on (CIRCUIT_REGISTRY id).
 * @property {number} timeLimitSec       ≤ 30.
 * @property {LicenceObjective} objective
 * @property {string} metric             What the medal thresholds measure.
 * @property {boolean} lowerIsBetter
 * @property {{ bronze: number, silver: number, gold: number }} thresholds
 */

/**
 * @typedef {Object} LicenceEvaluation
 * @property {string} testId
 * @property {boolean} passed      Objective met within the limit and bronze reached.
 * @property {Medal|null} medal
 * @property {number|null} metric  Measured value (null when it could not be measured).
 * @property {string[]} reasons    Why the test failed (empty when passed).
 * @property {Record<string, number>} details
 */

export const LicenceId = Object.freeze({
  STEER: 'steer',
  BOOST: 'boost',
  DRIFT: 'drift',
  AIR: 'air',
  WEAPONS: 'weapons'
});

/** Medals from worst to best. */
export const MEDALS = /** @type {const} */ (['bronze', 'silver', 'gold']);

/** @type {Readonly<Record<string, number>>} */
export const MEDAL_RANK = Object.freeze({ bronze: 1, silver: 2, gold: 3 });

/** Longest test allowed by the onboarding budget (seconds). */
export const MAX_TEST_SECONDS = 30;

/** Ignore more samples than this (a 30 s test at 120 Hz is 3600). */
const MAX_SAMPLES = 20000;

/** Gap between samples above which drift time is not credited (s). */
const MAX_SAMPLE_GAP = 0.25;

/** @type {ReadonlyArray<LicenceTestSpec>} */
export const LICENCE_TESTS = deepFreeze([
  {
    id: LicenceId.STEER,
    name: 'SLALOM CERTIFICATION',
    brief: 'Thread all six lane gates and cross the line.',
    circuitId: 'neo_tokyo',
    timeLimitSec: 24,
    objective: {
      type: 'gates',
      gates: [
        { s: 100, d: -5, halfWidth: 2.6 },
        { s: 200, d: 5, halfWidth: 2.6 },
        { s: 300, d: -5, halfWidth: 2.6 },
        { s: 400, d: 5, halfWidth: 2.6 },
        { s: 500, d: 0, halfWidth: 2.6 },
        { s: 600, d: -5, halfWidth: 2.6 }
      ],
      finishS: 700
    },
    metric: 'finishTimeSec',
    lowerIsBetter: true,
    thresholds: { bronze: 24, silver: 18, gold: 15 }
  },
  {
    id: LicenceId.BOOST,
    name: 'NITROUS LAUNCH',
    brief: 'Chain your boost and cover 1.8 km, touching hyperboost speed.',
    circuitId: 'cyber_overdrive',
    timeLimitSec: 28,
    objective: { type: 'distance', finishS: 1800, minTopSpeed: 110 },
    metric: 'finishTimeSec',
    lowerIsBetter: true,
    thresholds: { bronze: 28, silver: 22, gold: 19 }
  },
  {
    id: LicenceId.DRIFT,
    name: 'SLIP ANGLE EXAM',
    brief: 'Hold drifts on the wet asphalt for as long as you can.',
    circuitId: 'shibuya_rainstorm',
    timeLimitSec: 25,
    objective: { type: 'drift', minDriftSec: 6 },
    metric: 'driftSec',
    lowerIsBetter: false,
    thresholds: { bronze: 6, silver: 9, gold: 12 }
  },
  {
    id: LicenceId.AIR,
    name: 'AIR CONTROL',
    brief: 'Land nose-level off two orbital ramps. Jump the gap between them.',
    circuitId: 'helios_orbital',
    timeLimitSec: 30,
    objective: { type: 'landings', requiredLandings: 2, maxLandingPitch: 0.35 },
    metric: 'avgLandingPitchRad',
    lowerIsBetter: true,
    thresholds: { bronze: 0.35, silver: 0.2, gold: 0.1 }
  },
  {
    id: LicenceId.WEAPONS,
    name: 'LIVE-FIRE RANGE',
    brief: 'Destroy all eight drone targets before the clock runs out.',
    circuitId: 'crimson_forge',
    timeLimitSec: 30,
    objective: { type: 'targets', targetCount: 8, weaponId: WeaponId.PLASMA_CANNONS },
    metric: 'finishTimeSec',
    lowerIsBetter: true,
    thresholds: { bronze: 30, silver: 22, gold: 17 }
  }
]);

/** All licence ids in onboarding order. */
export const LICENCE_IDS = Object.freeze(LICENCE_TESTS.map((t) => t.id));

/**
 * @param {string} id
 * @returns {LicenceTestSpec|null}
 */
export function getLicenceTest(id) {
  return LICENCE_TESTS.find((t) => t.id === id) || null;
}

/**
 * @param {unknown} m
 * @returns {m is Medal}
 */
export function isMedal(m) {
  return typeof m === 'string' && Object.prototype.hasOwnProperty.call(MEDAL_RANK, m);
}

/**
 * The better of two medals (either may be null/undefined).
 * @param {Medal|null|undefined} a
 * @param {Medal|null|undefined} b
 * @returns {Medal|null}
 */
export function bestMedal(a, b) {
  const ra = isMedal(a) ? MEDAL_RANK[a] : 0;
  const rb = isMedal(b) ? MEDAL_RANK[b] : 0;
  if (ra === 0 && rb === 0) return null;
  return /** @type {Medal} */ (ra >= rb ? a : b);
}

/**
 * Whether a licence map holds `id` at `minMedal` or better.
 * @param {Record<string, string>|null|undefined} licences
 * @param {string} id
 * @param {Medal} [minMedal]
 * @returns {boolean}
 */
export function hasLicence(licences, id, minMedal = 'bronze') {
  if (!licences || !Object.prototype.hasOwnProperty.call(licences, id)) return false;
  const m = licences[id];
  return isMedal(m) && MEDAL_RANK[m] >= MEDAL_RANK[minMedal];
}

/**
 * Medal earned by a metric value, or null if it misses bronze.
 * @param {LicenceTestSpec} test
 * @param {number} value
 * @returns {Medal|null}
 */
export function medalFor(test, value) {
  const th = test.thresholds;
  const beats = test.lowerIsBetter ? (/** @type {number} */ lim) => value <= lim : (/** @type {number} */ lim) => value >= lim;
  if (beats(th.gold)) return 'gold';
  if (beats(th.silver)) return 'silver';
  if (beats(th.bronze)) return 'bronze';
  return null;
}

/**
 * Keep valid, time-ordered samples within the test limit.
 * @param {unknown} samples
 * @param {number} limit
 * @returns {TelemetrySample[]}
 */
function cleanSamples(samples, limit) {
  if (!Array.isArray(samples)) return [];
  /** @type {TelemetrySample[]} */
  const out = [];
  let lastT = -Infinity;
  const n = Math.min(samples.length, MAX_SAMPLES);
  for (let i = 0; i < n; i++) {
    const raw = samples[i];
    if (!isPlainObject(raw)) continue;
    const t = raw.t;
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t < lastT) continue;
    if (t > limit) break;
    lastT = t;
    out.push({
      t,
      s: toNum(raw.s, -1e7, 1e7, NaN),
      d: toNum(raw.d, -1e4, 1e4, NaN),
      speed: toNum(raw.speed, 0, 1e4, 0),
      pitch: toNum(raw.pitch, -10, 10, 0),
      boosting: raw.boosting === true,
      drifting: raw.drifting === true,
      airborne: raw.airborne === true,
      targetsDestroyed: toNum(raw.targetsDestroyed, 0, 1e6, 0)
    });
  }
  return out;
}

/**
 * Interpolated time at which track distance first reaches `targetS`.
 * @param {TelemetrySample[]} samples
 * @param {number} targetS
 * @returns {number|null}
 */
function timeAtDistance(samples, targetS) {
  for (let i = 0; i < samples.length; i++) {
    const b = samples[i];
    const bs = /** @type {number} */ (b.s);
    if (!Number.isFinite(bs) || bs < targetS) continue;
    const a = i > 0 ? samples[i - 1] : null;
    const as = a ? /** @type {number} */ (a.s) : NaN;
    if (!a || !Number.isFinite(as) || bs === as) return b.t;
    return a.t + ((targetS - as) / (bs - as)) * (b.t - a.t);
  }
  return null;
}

/**
 * Lateral offset where the car crosses track distance `gateS`, or null if it never does.
 * @param {TelemetrySample[]} samples
 * @param {number} gateS
 * @returns {number|null}
 */
function lateralAtDistance(samples, gateS) {
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    const as = /** @type {number} */ (a.s);
    const bs = /** @type {number} */ (b.s);
    const ad = /** @type {number} */ (a.d);
    const bd = /** @type {number} */ (b.d);
    if (![as, bs, ad, bd].every(Number.isFinite)) continue;
    if (as < gateS && bs >= gateS) {
      const k = (gateS - as) / (bs - as);
      return ad + (bd - ad) * k;
    }
  }
  return null;
}

/**
 * Evaluate a licence test from telemetry samples.
 * @param {string} testId
 * @param {unknown} rawSamples  Array of TelemetrySample (untrusted).
 * @returns {LicenceEvaluation}
 */
export function evaluateLicenceTest(testId, rawSamples) {
  const test = getLicenceTest(testId);
  if (!test) {
    return { testId, passed: false, medal: null, metric: null, reasons: ['unknown test'], details: {} };
  }
  const samples = cleanSamples(rawSamples, test.timeLimitSec);
  /** @type {string[]} */
  const reasons = [];
  /** @type {Record<string, number>} */
  const details = {};
  /** @type {number|null} */
  let metric = null;
  const obj = test.objective;

  if (samples.length < 2) {
    reasons.push('not enough telemetry');
  } else if (obj.type === 'gates') {
    let cleared = 0;
    for (const gate of obj.gates) {
      const d = lateralAtDistance(samples, gate.s);
      if (d !== null && Math.abs(d - gate.d) <= gate.halfWidth) cleared++;
    }
    details.gatesCleared = cleared;
    details.gatesTotal = obj.gates.length;
    if (cleared < obj.gates.length) reasons.push(`missed ${obj.gates.length - cleared} gate(s)`);
    metric = timeAtDistance(samples, obj.finishS);
    if (metric === null) reasons.push('did not reach the finish in time');
  } else if (obj.type === 'distance') {
    let top = 0;
    for (const smp of samples) top = Math.max(top, smp.speed || 0);
    details.topSpeed = top;
    if (top < obj.minTopSpeed) reasons.push(`top speed ${top.toFixed(0)} below ${obj.minTopSpeed} m/s`);
    metric = timeAtDistance(samples, obj.finishS);
    if (metric === null) reasons.push('did not reach the finish in time');
  } else if (obj.type === 'drift') {
    let drift = 0;
    for (let i = 1; i < samples.length; i++) {
      if (!samples[i - 1].drifting) continue;
      const dt = samples[i].t - samples[i - 1].t;
      if (dt > 0 && dt <= MAX_SAMPLE_GAP) drift += dt;
    }
    metric = drift;
    details.driftSec = drift;
    if (drift < obj.minDriftSec) reasons.push(`drifted ${drift.toFixed(1)} s, need ${obj.minDriftSec} s`);
  } else if (obj.type === 'landings') {
    let landings = 0;
    let clean = 0;
    let pitchSum = 0;
    for (let i = 1; i < samples.length; i++) {
      if (samples[i - 1].airborne && !samples[i].airborne) {
        const p = Math.abs(samples[i].pitch || 0);
        landings++;
        pitchSum += p;
        if (p <= obj.maxLandingPitch) clean++;
      }
    }
    details.landings = landings;
    details.cleanLandings = clean;
    if (landings > 0) metric = pitchSum / landings;
    if (clean < obj.requiredLandings) reasons.push(`${clean} clean landing(s), need ${obj.requiredLandings}`);
  } else if (obj.type === 'targets') {
    let destroyed = 0;
    for (const smp of samples) {
      destroyed = Math.max(destroyed, smp.targetsDestroyed || 0);
      if (metric === null && destroyed >= obj.targetCount) metric = smp.t;
    }
    details.targetsDestroyed = destroyed;
    if (metric === null) reasons.push(`destroyed ${destroyed}/${obj.targetCount} targets`);
  }

  const medal = metric === null ? null : medalFor(test, metric);
  if (reasons.length === 0 && medal === null) reasons.push(`${test.metric} missed the bronze mark`);
  const passed = reasons.length === 0;
  return { testId, passed, medal: passed ? medal : null, metric, reasons, details };
}
