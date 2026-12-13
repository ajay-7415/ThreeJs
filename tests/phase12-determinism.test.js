/**
 * Expansion Phase 6 (QA) — determinism suite.
 *
 * - The headless TimeTrialSim replays a tape to the same hashState at EVERY step,
 *   on every shipped circuit with every shipped car.
 * - The live player path (PlayerVessel.update) fed the same quantised inputs
 *   stays bit-identical to the sim on every circuit and car.
 * - The sim never reads Math.random or a clock.
 * - verifyRun's behaviour for a single flipped input is pinned down: every flip
 *   that changes the run is visible in the state hash, and flips that change the
 *   outcome are rejected. (Flips whose effect stays inside VERIFY_TOLERANCE are
 *   accepted by design, but the server stores the re-simulated time, so they
 *   gain nothing.)
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  TimeTrialSim, SIM_STEP, SIM_VERSION, verifyRun, hashState, withMutedEvents, VERIFY_TOLERANCE
} from '../shared/simCore.js';
import { InputTape, packFlags, createStepInput } from '../shared/inputTape.js';
import { RaceEvent } from '../shared/raceRules.js';
import { CONFIG } from '../src/config/constants.js';
import { CIRCUIT_REGISTRY, getCircuitByIndex } from '../src/track/circuitRegistry.js';
import { playerVessel } from '../src/entities/player.js';
import { saveSystem } from '../src/core/save.js';
import { trackSpline } from '../src/math/spline3d.js';

const SHIP_COUNT = CONFIG.SHIPS.length;
const CIRCUIT_COUNT = CIRCUIT_REGISTRY.length;
const MAX_LAP_STEPS = 60 * 75;

/** @param {number} circuitIndex @param {number} shipIndex */
function setupFor(circuitIndex, shipIndex) {
  return { simVersion: SIM_VERSION, circuitIndex, laps: 1, shipIndex, wingId: 'stock_gt', shieldsLevel: 1, overdriveLevel: 1 };
}

/**
 * Closed-loop autopilot with every input kind: steering, boost, drift-brake taps
 * and pitch while airborne. Inputs are quantised through the tape exactly as the
 * live recorder does.
 */
function recordRun(setup, maxSteps = MAX_LAP_STEPS) {
  const sim = new TimeTrialSim(setup);
  const tape = new InputTape();
  const intent = createStepInput();
  withMutedEvents(() => {
    for (let i = 0; i < maxSteps; i++) {
      const p = sim.physics;
      intent.steer = Math.max(-1, Math.min(1, -p.d * 0.15 - p.lateralVelocity * 0.05 + Math.sin(i * 0.013) * 0.3));
      intent.boost = sim.car.boostEnergy > 30 && (i % 600) < 400;
      intent.brake = (i % 900) > 860;
      intent.pitchUp = p.isAirborne && (i % 2 === 0);
      intent.pitchDown = false;
      intent.steer = tape.push(intent.steer, packFlags(intent));
      if (sim.step(intent) & RaceEvent.FINISH) break;
    }
  });
  return { tape, result: sim.result() };
}

/** Replay a tape step by step, returning the hash after every step. */
function hashTrace(setup, tape) {
  const sim = new TimeTrialSim(setup);
  const input = createStepInput();
  const hashes = new Array(tape.length);
  withMutedEvents(() => {
    for (let i = 0; i < tape.length; i++) {
      tape.read(i, input);
      sim.step(input);
      hashes[i] = hashState(sim.physics, sim.car, sim.steps);
    }
  });
  return { hashes, result: sim.result() };
}

/** Copy a tape, changing one step. */
function withFlip(tape, at, mutate) {
  const out = new InputTape();
  const s = createStepInput();
  for (let i = 0; i < tape.length; i++) {
    tape.read(i, s);
    if (i === at) mutate(s);
    out.push(s.steer, packFlags(s));
  }
  return out;
}

const COMBOS = [];
for (let c = 0; c < CIRCUIT_COUNT; c++) for (let s = 0; s < SHIP_COUNT; s++) COMBOS.push([c, s]);

const RUNS = new Map();
/** One recorded lap per circuit/car, shared by the tests below. */
function runFor(c, s) {
  const key = `${c}:${s}`;
  if (!RUNS.has(key)) RUNS.set(key, recordRun(setupFor(c, s)));
  return RUNS.get(key);
}

describe('TimeTrialSim determinism', () => {
  it('covers every shipped circuit and car', () => {
    expect(CIRCUIT_COUNT).toBeGreaterThanOrEqual(8);
    expect(SHIP_COUNT).toBeGreaterThanOrEqual(8);
    expect(COMBOS).toHaveLength(CIRCUIT_COUNT * SHIP_COUNT);
  });

  it.each(COMBOS)('circuit %i, ship %i: the autopilot finishes and two replays agree at every step', (c, s) => {
    const setup = setupFor(c, s);
    const { tape, result } = runFor(c, s);
    expect(result.finished).toBe(true);

    const a = hashTrace(setup, tape);
    const b = hashTrace(setup, tape);
    expect(a.hashes).toHaveLength(tape.length);
    // compare the whole per-step trace; report the first divergence if any
    const firstDiff = a.hashes.findIndex((h, i) => h !== b.hashes[i]);
    expect(firstDiff).toBe(-1);
    expect(a.result.stateHash).toBe(result.stateHash);
    expect(a.result.finishMs).toBe(result.finishMs);
    // and a run through the base64url encoding is the same run
    const decoded = InputTape.fromBase64Url(tape.toBase64Url());
    expect(new TimeTrialSim(setup).run(decoded).stateHash).toBe(result.stateHash);
  });

  it('a replay is unaffected by whatever ran on the shared spline before it', () => {
    const setup = setupFor(3, 2);
    const { tape, result } = runFor(3, 2);
    new TimeTrialSim(setupFor(7, 5)).run(runFor(7, 5).tape);
    trackSpline.configureCircuit(0, null, getCircuitByIndex(0).featureZones);
    expect(new TimeTrialSim(setup).run(tape).stateHash).toBe(result.stateHash);
  });

  it('different cars and circuits really produce different runs', () => {
    // Different trajectories can converge to the same rounded finish state.
    const hashes = new Set(COMBOS.map(([c, s]) =>
      hashTrace(setupFor(c, s), runFor(c, s).tape).hashes.join('')
    ));
    expect(hashes.size).toBe(COMBOS.length);
  });

  it('never reads Math.random, Date.now or performance.now', () => {
    const setup = setupFor(5, 4);
    const { tape, result } = runFor(5, 4);
    const boom = () => { throw new Error('non-deterministic source used by the sim'); };
    const spies = [
      vi.spyOn(Math, 'random').mockImplementation(boom),
      vi.spyOn(Date, 'now').mockImplementation(boom),
      vi.spyOn(performance, 'now').mockImplementation(boom)
    ];
    try {
      expect(new TimeTrialSim(setup).run(tape).stateHash).toBe(result.stateHash);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

describe('live PlayerVessel parity on every circuit and car', () => {
  const PARITY_STEPS = 60 * 25;
  const original = { ship: playerVessel.shipIndex };

  afterEach(() => {
    playerVessel.setShip(original.ship);
  });

  it.each(COMBOS)('circuit %i, ship %i: PlayerVessel.update matches the sim bit for bit', (c, s) => {
    playerVessel.setShip(s);
    const setup = {
      ...setupFor(c, s),
      wingId: saveSystem.getLoadout()?.wingId || 'stock_gt',
      shieldsLevel: saveSystem.getUpgradeLevel('shields'),
      overdriveLevel: saveSystem.getUpgradeLevel('overdrive')
    };
    const { tape } = recordRun(setup, PARITY_STEPS);
    const sim = new TimeTrialSim(setup);
    trackSpline.configureCircuit(c, null, getCircuitByIndex(c).featureZones);

    let firstDiff = -1;
    withMutedEvents(() => {
      playerVessel.reset();
      const step = createStepInput();
      for (let i = 0; i < tape.length && firstDiff < 0; i++) {
        tape.read(i, step);
        playerVessel.update(SIM_STEP, step.steer, step.boost, step.brake, step);
        sim.step(step);
        if (hashState(playerVessel.physics, playerVessel, i + 1) !== hashState(sim.physics, sim.car, sim.steps)) firstDiff = i;
      }
    });
    expect(firstDiff).toBe(-1);
    expect(playerVessel.physics.s).toBe(sim.physics.s);
    expect(playerVessel.physics.d).toBe(sim.physics.d);
    expect(playerVessel.physics.h).toBe(sim.physics.h);
    expect(playerVessel.boostEnergy).toBe(sim.car.boostEnergy);
  });
});

describe('verifyRun and a single flipped input', () => {
  const setup = setupFor(2, 0);
  const honest = () => runFor(2, 0);

  it('accepts the untouched run', () => {
    const { tape, result } = honest();
    const v = verifyRun(setup, tape, { finishMs: result.finishMs, checkpoints: result.checkpoints });
    expect(v.ok).toBe(true);
    expect(v.simulatedMs).toBe(result.finishMs);
  });

  it('every flipped steer input changes the state hash', () => {
    const { tape, result } = honest();
    for (const at of [0, 1, 120, Math.floor(tape.length / 2), tape.length - 2]) {
      const flipped = withFlip(tape, at, (s) => { s.steer = s.steer === 0 ? 1 : -s.steer; });
      expect(new TimeTrialSim(setup).run(flipped).stateHash).not.toBe(result.stateHash);
    }
  });

  it('every flipped boost input changes the state hash', () => {
    const { tape, result } = honest();
    for (const at of [10, 300, 700, 1000]) {
      const flipped = withFlip(tape, at, (s) => { s.boost = !s.boost; });
      expect(new TimeTrialSim(setup).run(flipped).stateHash).not.toBe(result.stateHash);
    }
  });

  it('rejects a flipped input that changes the outcome, with a reason', () => {
    const { tape, result } = honest();
    const claim = { finishMs: result.finishMs, checkpoints: result.checkpoints };
    // Find a single change that actually prevents a finish under the current physics.
    for (let at = 0; at < tape.length; at += 97) {
      const changed = withFlip(tape, at, s => { s.boost = !s.boost; });
      if (new TimeTrialSim(setup).run(changed).finished) continue;
      const v = verifyRun(setup, changed, claim);
      expect(v.ok).toBe(false);
      expect(v.reason).toMatch(/does not finish/);
      return;
    }
    throw new Error('No single boost change caused a missed finish');
  });

  it('any flip it accepts re-simulates to within tolerance, and that simulated time is what counts', () => {
    const { tape, result } = honest();
    const claim = { finishMs: result.finishMs, checkpoints: result.checkpoints };
    const allowed = Math.max(VERIFY_TOLERANCE.finishMs, result.finishMs * VERIFY_TOLERANCE.finishRatio);
    let accepted = 0;
    let rejected = 0;
    for (let at = 0; at < tape.length; at += 97) {
      for (const mutate of [(s) => { s.boost = !s.boost; }, (s) => { s.steer = s.steer === 0 ? 1 : -s.steer; }]) {
        const v = verifyRun(setup, withFlip(tape, at, mutate), claim);
        if (v.ok) {
          accepted++;
          expect(Math.abs(v.simulatedMs - claim.finishMs)).toBeLessThanOrEqual(allowed);
        } else {
          rejected++;
        }
      }
    }
    expect(accepted + rejected).toBeGreaterThan(20);
    expect(rejected).toBeGreaterThan(0);
  });

  it('a byte flipped in the encoded tape is caught before simulation', () => {
    const { tape } = honest();
    const enc = tape.toBase64Url();
    const i = Math.floor(enc.length / 2);
    const flipped = enc.slice(0, i) + (enc[i] === 'A' ? 'B' : 'A') + enc.slice(i + 1);
    expect(() => InputTape.fromBase64Url(flipped)).toThrow();
  });
});
