// @ts-check
/**
 * CYBERDRIVE 2099 — Headless deterministic driving simulation.
 *
 * Re-runs a Time Trial from its setup + input tape with exactly the same code
 * paths the live game uses for the player car:
 *
 *   boostModel.stepBoost -> VehiclePhysics.update -> pending boost awards ->
 *   TrackFeatureSystem (pit repair, skyways) -> RaceProgressTracker
 *
 * This is what the leaderboard server uses to verify a submitted lap time, and
 * what the client uses to rebuild a ghost from a tape. No DOM, no rendering, no
 * wall clock; the only state is the shared track spline, which is reconfigured
 * for the run (so never run it while a live race is using the spline in the same
 * page; the server and tests are unaffected).
 *
 * Determinism notes:
 * - Same engine (V8 in Chrome/Edge and Node) reproduces runs bit for bit.
 * - Other engines may differ in the last bits of Math.sin/cos, so verification
 *   compares with a small tolerance (see verifyRun) instead of exact equality.
 */

import { CONFIG } from '../src/config/constants.js';
import { VehiclePhysics } from '../src/systems/vehiclePhysics.js';
import { trackSpline } from '../src/math/spline3d.js';
import { TrackFeatureSystem } from '../src/track/trackFeatures.js';
import { getCircuitByIndex, CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';
import { computeEffectiveShipStats } from '../src/entities/vehicles/vehicleCatalog.js';
import { stepBoost, addBoost } from '../src/systems/boostModel.js';
import { eventBus } from '../src/core/eventBus.js';
import { RaceProgressTracker, RaceEvent } from './raceRules.js';
import { createStepInput, MAX_TAPE_STEPS } from './inputTape.js';
import { describeVersion } from './protocol.js';

export const SIM_STEP = CONFIG.PHYSICS.STEP;
export const SIM_VERSION = 4; // 4: jump, dodge and road gaps

/**
 * Everything besides the inputs that influences a Time Trial run.
 * @typedef {object} RunSetup
 * @property {number} simVersion     must equal SIM_VERSION
 * @property {number} circuitIndex
 * @property {number} laps
 * @property {number} shipIndex
 * @property {string} wingId
 * @property {number} shieldsLevel   1..5
 * @property {number} overdriveLevel 1..5
 */

/**
 * Validate and normalise a setup coming from an untrusted client.
 * @param {any} raw
 * @returns {{ ok: true, value: RunSetup } | { ok: false, error: string }}
 */
export function sanitizeRunSetup(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'setup must be an object' };
  /** @param {unknown} v @param {number} lo @param {number} hi */
  const int = (v, lo, hi) => (Number.isInteger(v) && /** @type {number} */ (v) >= lo && /** @type {number} */ (v) <= hi);
  if (raw.simVersion !== SIM_VERSION) return { ok: false, error: `unsupported simVersion ${describeVersion(raw.simVersion)}` };
  if (!int(raw.circuitIndex, 0, CIRCUIT_REGISTRY.length - 1)) return { ok: false, error: 'bad circuitIndex' };
  if (!int(raw.laps, 1, 10)) return { ok: false, error: 'bad laps' };
  if (!int(raw.shipIndex, 0, CONFIG.SHIPS.length - 1)) return { ok: false, error: 'bad shipIndex' };
  if (typeof raw.wingId !== 'string' || raw.wingId.length > 40) return { ok: false, error: 'bad wingId' };
  if (!int(raw.shieldsLevel, 1, 5)) return { ok: false, error: 'bad shieldsLevel' };
  if (!int(raw.overdriveLevel, 1, CONFIG.UPGRADES.overdrive.maxLevel)) return { ok: false, error: 'bad overdriveLevel' };
  return {
    ok: true,
    value: {
      simVersion: SIM_VERSION,
      circuitIndex: raw.circuitIndex,
      laps: raw.laps,
      shipIndex: raw.shipIndex,
      wingId: raw.wingId,
      shieldsLevel: raw.shieldsLevel,
      overdriveLevel: raw.overdriveLevel
    }
  };
}

/**
 * Lightweight stand-in for the player that TrackFeatureSystem talks to.
 */
class SimCar {
  constructor() {
    this.boostEnergy = 100;
    this.boostDepleted = false;
    this.isBoosting = false;
    this.isBraking = false;
    this.shield = 100;
    this.maxShield = 100;
    this.isAirborne = false;
  }
  /** @param {number} amount */
  rechargeShield(amount) {
    this.shield = Math.min(this.maxShield, this.shield + amount);
  }
  /** @param {number} amount */
  rechargeBoost(amount) {
    addBoost(this, amount);
  }
}

/**
 * Checkpoint sample recorded once per second of simulated time; the verifier
 * compares these against the client's claimed trajectory.
 * @typedef {{ t: number, s: number, d: number, v: number }} SimCheckpoint
 */

export class TimeTrialSim {
  /** @param {RunSetup} setup */
  constructor(setup) {
    const checked = sanitizeRunSetup(setup);
    if (!checked.ok) throw new RangeError(checked.error);
    this.setup = checked.value;

    this.physics = new VehiclePhysics();
    this.features = new TrackFeatureSystem();
    this.car = new SimCar();
    this.tracker = new RaceProgressTracker({
      lapLength: CONFIG.PROGRESSION.LAP_LENGTH_METERS,
      totalLaps: this.setup.laps
    });
    this.stats = computeEffectiveShipStats(this.setup.shipIndex, this.setup.wingId, { shields: this.setup.shieldsLevel });
    this._physicsInput = { steer: 0, boost: false, brake: false, pitchUp: false, pitchDown: false, jump: false, dodge: false };
    this.steps = 0;
    /** @type {SimCheckpoint[]} */
    this.checkpoints = [];
    this._nextCheckpointT = 0;
    this.reset();
  }

  reset() {
    const circuit = getCircuitByIndex(this.setup.circuitIndex);
    trackSpline.clearCustomTrack();
    trackSpline.configureCircuit(this.setup.circuitIndex, null, circuit.featureZones);
    this.physics.reset(0, 0);
    this.features.reset();
    this.car.boostEnergy = 100;
    this.car.isBoosting = false;
    this.car.isBraking = false;
    this.car.shield = this.car.maxShield;
    this.car.isAirborne = false;
    this.tracker.reset({ lapLength: CONFIG.PROGRESSION.LAP_LENGTH_METERS, totalLaps: this.setup.laps });
    this.steps = 0;
    this.checkpoints.length = 0;
    this._nextCheckpointT = 0;
  }

  /**
   * Advance one fixed step with decoded inputs. Mirrors PlayerVessel.update order.
   * @param {import('./inputTape.js').StepInput} input
   * @returns {number} RaceEvent mask
   */
  step(input) {
    const dt = SIM_STEP;
    const car = this.car;

    stepBoost(car, input.boost, input.brake, dt, this.setup.overdriveLevel);

    const pi = this._physicsInput;
    pi.steer = input.steer;
    pi.boost = car.isBoosting;
    pi.brake = car.isBraking;
    pi.pitchUp = input.pitchUp;
    pi.pitchDown = input.pitchDown;
    pi.jump = input.jump;
    pi.dodge = input.dodge;
    this.physics.savePrevState();
    this.physics.update(dt, pi, this.stats);
    car.isAirborne = this.physics.isAirborne;

    if (this.physics.pendingBoostAward > 0) {
      addBoost(car, this.physics.pendingBoostAward);
      this.physics.pendingBoostAward = 0;
    }

    this.features.updatePlayerFeatures(dt, this.physics.prevS, this.physics.s, this.physics.d, this.physics.h, trackSpline, car);

    this.steps++;
    const events = this.tracker.update(dt, this.physics.s);

    if (this.tracker.time >= this._nextCheckpointT) {
      this.checkpoints.push({
        t: this._nextCheckpointT,
        s: this.physics.s,
        d: this.physics.d,
        v: this.physics.forwardVelocity
      });
      this._nextCheckpointT += 1;
    }
    return events;
  }

  /**
   * Run a whole tape. Physics events are muted while running so a headless
   * replay never triggers HUD, audio or camera reactions.
   * @param {import('./inputTape.js').InputTape} tape
   * @param {{ stopAtFinish?: boolean }} [opts]
   */
  run(tape, opts = {}) {
    const stopAtFinish = opts.stopAtFinish !== false;
    const input = createStepInput();
    const limit = Math.min(tape.length, MAX_TAPE_STEPS);
    return withMutedEvents(() => {
      for (let i = 0; i < limit; i++) {
        tape.read(i, input);
        const ev = this.step(input);
        if (stopAtFinish && (ev & RaceEvent.FINISH)) break;
      }
      return this.result();
    });
  }

  /** Summary of the run so far. */
  result() {
    const snap = this.tracker.snapshot();
    return {
      ...snap,
      steps: this.steps,
      finalS: this.physics.s,
      checkpoints: this.checkpoints.slice(),
      stateHash: hashState(this.physics, this.car, this.steps)
    };
  }
}

/**
 * Quantised FNV-1a hash of the car state, for determinism tests and quick
 * client/server agreement checks.
 * @param {VehiclePhysics} physics
 * @param {{ boostEnergy: number }} car
 * @param {number} steps
 */
export function hashState(physics, car, steps) {
  const vals = [steps, physics.s, physics.d, physics.h, physics.forwardVelocity, physics.lateralVelocity, car.boostEnergy];
  let h = 0x811c9dc5;
  for (const v of vals) {
    const q = Math.round(v * 1000) | 0;
    for (let k = 0; k < 4; k++) {
      h ^= (q >>> (k * 8)) & 0xff;
      h = Math.imul(h, 0x01000193);
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Run `fn` with every event bus channel muted, restoring the previous mute set.
 * @template T
 * @param {() => T} fn
 * @returns {T}
 */
export function withMutedEvents(fn) {
  const bus = /** @type {any} */ (eventBus);
  const prevMuted = new Set(bus.mutedEvents);
  const prevEmit = bus.emit;
  bus.emit = () => {};
  try {
    return fn();
  } finally {
    bus.emit = prevEmit;
    bus.mutedEvents = prevMuted;
  }
}

/** Default verification tolerances (see module notes on cross-engine floats). */
export const VERIFY_TOLERANCE = Object.freeze({
  finishMs: 120,          // absolute ms difference allowed on the final time
  finishRatio: 0.004,     // or 0.4 % of the time, whichever is larger
  checkpointS: 6.0,       // metres of along-track drift allowed per checkpoint
  maxCheckpointMisses: 3  // checkpoints allowed outside tolerance
});

/**
 * Re-simulate a claimed run and decide whether the claim is credible.
 * @param {RunSetup} setup
 * @param {import('./inputTape.js').InputTape} tape
 * @param {{ finishMs: number, checkpoints?: Array<{ t: number, s: number }> }} claim
 * @param {typeof VERIFY_TOLERANCE} [tol]
 * @returns {{ ok: boolean, reason: string, simulatedMs: number, claimedMs: number, result: ReturnType<TimeTrialSim['result']> }}
 */
export function verifyRun(setup, tape, claim, tol = VERIFY_TOLERANCE) {
  const sim = new TimeTrialSim(setup);
  const result = sim.run(tape);
  const claimedMs = Number(claim.finishMs);
  const out = (ok, reason) => ({ ok, reason, simulatedMs: result.finishMs, claimedMs, result });

  if (!result.finished) return out(false, 'tape does not finish the race');
  if (!Number.isFinite(claimedMs) || claimedMs <= 0) return out(false, 'missing claimed time');

  const allowed = Math.max(tol.finishMs, result.finishMs * tol.finishRatio);
  if (Math.abs(result.finishMs - claimedMs) > allowed) {
    return out(false, `time mismatch: simulated ${result.finishMs} ms vs claimed ${claimedMs} ms`);
  }
  // The leaderboard records the simulated time, never a faster claim.
  if (Array.isArray(claim.checkpoints) && claim.checkpoints.length > 0) {
    let misses = 0;
    const n = Math.min(claim.checkpoints.length, result.checkpoints.length);
    for (let i = 0; i < n; i++) {
      if (Math.abs(claim.checkpoints[i].s - result.checkpoints[i].s) > tol.checkpointS) misses++;
    }
    if (misses > tol.maxCheckpointMisses) return out(false, `trajectory mismatch at ${misses} checkpoints`);
  }
  return out(true, 'verified');
}
