// @ts-check
/**
 * CYBERDRIVE 2099 — Licence test run: records driving telemetry for one career
 * licence drill and grades it with career/licenceTests.js.
 *
 * The drill ends at its time limit, or earlier once the objective is plainly
 * complete (finish distance reached, all targets destroyed). Samples are taken
 * every few fixed steps into a pre-sized array (a 30 s drill is < 1000 samples).
 */

import { eventBus, Events } from '../core/eventBus.js';
import { evaluateLicenceTest, MAX_TEST_SECONDS } from '../career/licenceTests.js';

/** Fixed steps between telemetry samples (60 Hz / 2 = 30 samples per second). */
export const SAMPLE_EVERY_STEPS = 2;

/**
 * Car state the recorder reads each step (PlayerVessel satisfies it).
 * @typedef {object} LicenceCarView
 * @property {{ s: number, d: number, pitch: number, isDrifting: boolean, isAirborne: boolean, airSource?: string }} physics
 * @property {number} forwardVelocity
 * @property {boolean} isBoosting
 */

/**
 * Watches a drill (HUD, 3D gates). Every callback is optional. onLicenceStep
 * runs every fixed step, so implementations must not allocate.
 * @typedef {object} LicenceObserver
 * @property {(run: LicenceRun) => void} [onLicenceStart]
 * @property {(run: LicenceRun, dt: number) => void} [onLicenceStep]
 * @property {(gateIndex: number, cleared: boolean, run: LicenceRun) => void} [onLicenceGate]
 * @property {(run: LicenceRun, evaluation: import('../career/licenceTests.js').LicenceEvaluation|null) => void} [onLicenceEnd]
 *           evaluation is null when the drill was aborted (quit, restart)
 */

/** In the air off a ramp. Hops with the jump button and falls into a gap do not count as ramp landings.
 * @param {{ isAirborne: boolean, airSource?: string }} p */
const offRamp = (p) => !!p.isAirborne && p.airSource !== 'jump' && p.airSource !== 'fall';

export class LicenceRun {
  /** @param {{ bus?: typeof eventBus }} [deps] */
  constructor(deps = {}) {
    this.bus = deps.bus || eventBus;
    /** @type {import('../career/licenceTests.js').LicenceTestSpec|any|null} */
    this.test = null;
    this.active = false;
    this.time = 0;
    this.steps = 0;
    this.targetsDestroyed = 0;
    /** @type {import('../career/licenceTests.js').TelemetrySample[]} */
    this.samples = [];
    /** @type {import('../career/licenceTests.js').LicenceEvaluation|null} */
    this.evaluation = null;
    /** @type {((evaluation: import('../career/licenceTests.js').LicenceEvaluation) => void)|null} */
    this.onComplete = null;
    /** @type {Array<() => void>} */
    this._subs = [];
    /** @type {LicenceObserver[]} */
    this._observers = [];

    // Live objective progress (the evaluator stays the source of truth for grading)
    this.distance = 0;
    this.topSpeed = 0;
    this.driftSec = 0;
    this.landings = 0;
    this.cleanLandings = 0;
    this.gateIndex = 0;
    this.gatesCleared = 0;
    this._prevS = NaN;
    this._prevD = 0;
    this._wasDrifting = false;
    this._wasAirborne = false;
  }

  /**
   * @param {LicenceObserver} observer
   * @returns {() => void} unsubscribe
   */
  addObserver(observer) {
    this._observers.push(observer);
    return () => {
      const i = this._observers.indexOf(observer);
      if (i !== -1) this._observers.splice(i, 1);
    };
  }

  /** Gates of the current drill (empty for non-gate drills). */
  get gates() {
    const o = this.test?.objective;
    return o && o.type === 'gates' && Array.isArray(o.gates) ? o.gates : EMPTY;
  }

  /**
   * @param {{ testId: string, timeLimitSec: number, objective: any }} test  the hub's LicenceLaunch
   */
  start(test) {
    this.stop();
    this.test = test;
    this.active = true;
    this.time = 0;
    this.steps = 0;
    this.targetsDestroyed = 0;
    this.samples.length = 0;
    this.evaluation = null;
    this.distance = 0;
    this.topSpeed = 0;
    this.driftSec = 0;
    this.landings = 0;
    this.cleanLandings = 0;
    this.gateIndex = 0;
    this.gatesCleared = 0;
    this._prevS = NaN;
    this._prevD = 0;
    this._wasDrifting = false;
    this._wasAirborne = false;
    this._subs.push(
      this.bus.on(Events.DRONE_DESTROYED, () => {
        if (this.active) this.targetsDestroyed++;
      })
    );
    for (let i = 0; i < this._observers.length; i++) this._observers[i].onLicenceStart?.(this);
  }

  get timeLimit() {
    const limit = this.test ? Number(this.test.timeLimitSec) : MAX_TEST_SECONDS;
    return Math.min(MAX_TEST_SECONDS, Number.isFinite(limit) && limit > 0 ? limit : MAX_TEST_SECONDS);
  }

  get timeLeft() {
    return Math.max(0, this.timeLimit - this.time);
  }

  /**
   * One fixed step, after the player has moved.
   * @param {number} dt
   * @param {LicenceCarView} car
   */
  afterStep(dt, car) {
    if (!this.active || !this.test) return;
    this.time += dt;
    this.steps++;
    const p = car.physics;
    this._trackProgress(dt, p, car.forwardVelocity);
    // epsilon: 1500 steps of 1/60 s sum to just under 25 s in floating point
    const done = this._objectiveDone(p.s) || this.time >= this.timeLimit - 1e-6;
    if (this.steps % SAMPLE_EVERY_STEPS === 0 || done) {
      this.samples.push({
        t: this.time,
        s: p.s,
        d: p.d,
        speed: car.forwardVelocity,
        pitch: p.pitch,
        boosting: !!car.isBoosting,
        drifting: !!p.isDrifting,
        airborne: offRamp(p),
        targetsDestroyed: this.targetsDestroyed
      });
    }
    for (let i = 0; i < this._observers.length; i++) this._observers[i].onLicenceStep?.(this, dt);
    if (done) this.finish();
  }

  /**
   * Live progress for the HUD and gates, mirroring evaluateLicenceTest.
   * @param {number} dt
   * @param {{ s: number, d: number, pitch: number, isDrifting: boolean, isAirborne: boolean, airSource?: string }} p
   * @param {number} speed
   */
  _trackProgress(dt, p, speed) {
    this.distance = p.s;
    if (speed > this.topSpeed) this.topSpeed = speed;
    if (this._wasDrifting) this.driftSec += dt;
    this._wasDrifting = !!p.isDrifting;
    const airborne = offRamp(p);
    if (this._wasAirborne && !airborne) {
      this.landings++;
      const max = Number(this.test?.objective?.maxLandingPitch);
      if (!Number.isFinite(max) || Math.abs(p.pitch || 0) <= max) this.cleanLandings++;
    }
    this._wasAirborne = airborne;

    const gates = this.gates;
    if (Number.isFinite(this._prevS)) {
      while (this.gateIndex < gates.length && this._prevS < gates[this.gateIndex].s && p.s >= gates[this.gateIndex].s) {
        const gate = gates[this.gateIndex];
        const k = (gate.s - this._prevS) / (p.s - this._prevS);
        const d = this._prevD + (p.d - this._prevD) * k;
        const cleared = Math.abs(d - gate.d) <= gate.halfWidth;
        if (cleared) this.gatesCleared++;
        const index = this.gateIndex++;
        for (let i = 0; i < this._observers.length; i++) this._observers[i].onLicenceGate?.(index, cleared, this);
      }
    }
    this._prevS = p.s;
    this._prevD = p.d;
  }

  /** @param {number} s */
  _objectiveDone(s) {
    const o = this.test?.objective;
    if (!o) return false;
    if ((o.type === 'gates' || o.type === 'distance') && Number.isFinite(o.finishS)) return s >= o.finishS;
    if (o.type === 'targets' && Number.isFinite(o.targetCount)) return this.targetsDestroyed >= o.targetCount;
    return false; // drift / landings drills use the full time
  }

  /** Grade the drill now (also used when the car is destroyed mid-test). */
  finish() {
    if (!this.active || !this.test) return this.evaluation;
    this.active = false;
    this._unsubscribe();
    this.evaluation = evaluateLicenceTest(this.test.testId, this.samples);
    for (let i = 0; i < this._observers.length; i++) this._observers[i].onLicenceEnd?.(this, this.evaluation);
    this.bus.emit(Events.LICENCE_RESULT, this.evaluation);
    if (this.onComplete) this.onComplete(this.evaluation);
    return this.evaluation;
  }

  /** Abort without grading (quit to menu). */
  stop() {
    const wasActive = this.active;
    this.active = false;
    this._unsubscribe();
    if (wasActive) for (let i = 0; i < this._observers.length; i++) this._observers[i].onLicenceEnd?.(this, null);
  }

  _unsubscribe() {
    for (const off of this._subs) off();
    this._subs.length = 0;
  }
}

/** @type {ReadonlyArray<any>} */
const EMPTY = Object.freeze([]);

export const licenceRun = new LicenceRun();
