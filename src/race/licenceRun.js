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
 * @property {{ s: number, d: number, pitch: number, isDrifting: boolean, isAirborne: boolean }} physics
 * @property {number} forwardVelocity
 * @property {boolean} isBoosting
 */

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
    this._subs.push(
      this.bus.on(Events.DRONE_DESTROYED, () => {
        if (this.active) this.targetsDestroyed++;
      })
    );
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
        airborne: !!p.isAirborne,
        targetsDestroyed: this.targetsDestroyed
      });
    }
    if (done) this.finish();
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
    this.bus.emit(Events.LICENCE_RESULT, this.evaluation);
    if (this.onComplete) this.onComplete(this.evaluation);
    return this.evaluation;
  }

  /** Abort without grading (quit to menu). */
  stop() {
    this.active = false;
    this._unsubscribe();
  }

  _unsubscribe() {
    for (const off of this._subs) off();
    this._subs.length = 0;
  }
}

export const licenceRun = new LicenceRun();
