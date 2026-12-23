/**
 * Expansion Phase 3 — deterministic headless simulation, replay and verification.
 */

import { describe, it, expect } from 'vitest';
import {
  TimeTrialSim, SIM_STEP, SIM_VERSION, verifyRun, sanitizeRunSetup, withMutedEvents
} from '../shared/simCore.js';
import { InputTape, packFlags, createStepInput } from '../shared/inputTape.js';
import { RaceEvent } from '../shared/raceRules.js';
import { eventBus, Events } from '../src/core/eventBus.js';
import { playerVessel } from '../src/entities/player.js';
import { saveSystem } from '../src/core/save.js';
import { trackSpline } from '../src/math/spline3d.js';
import { getCircuitByIndex } from '../src/track/circuitRegistry.js';
import { CONFIG } from '../src/config/constants.js';
import { checkRunSetup } from '../shared/protocol.js';

const SETUP = Object.freeze({
  simVersion: SIM_VERSION,
  circuitIndex: 2,
  laps: 1,
  shipIndex: 0,
  wingId: 'stock_gt',
  shieldsLevel: 1,
  overdriveLevel: 1
});

/**
 * A simple autopilot: steer back to the centre line, boost on straights,
 * occasional drift-brake taps. Produces a varied, realistic tape.
 */
function autopilot(sim, i, out) {
  const p = sim.physics;
  out.steer = Math.max(-1, Math.min(1, -p.d * 0.15 - p.lateralVelocity * 0.05 + Math.sin(i * 0.013) * 0.3));
  out.boost = sim.car.boostEnergy > 30 && (i % 600) < 400;
  out.brake = (i % 900) > 860;
  out.pitchUp = p.isAirborne && (i % 2 === 0);
  out.pitchDown = false;
  return out;
}

/** Drive a sim with the autopilot, recording a tape exactly as the live game will. */
function recordRun(setup, maxSteps = 60 * 90) {
  const sim = new TimeTrialSim(setup);
  const tape = new InputTape();
  const intent = createStepInput();
  const applied = createStepInput();
  withMutedEvents(() => {
    for (let i = 0; i < maxSteps; i++) {
      autopilot(sim, i, intent);
      applied.steer = tape.push(intent.steer, packFlags(intent)); // quantized, as recorded
      applied.boost = intent.boost;
      applied.brake = intent.brake;
      applied.pitchUp = intent.pitchUp;
      applied.pitchDown = intent.pitchDown;
      if (sim.step(applied) & RaceEvent.FINISH) break;
    }
  });
  return { sim, tape, result: sim.result() };
}

describe('sanitizeRunSetup', () => {
  it('accepts a valid setup and rejects tampering', () => {
    expect(sanitizeRunSetup(SETUP).ok).toBe(true);
    expect(sanitizeRunSetup({ ...SETUP, simVersion: 99 }).ok).toBe(false);
    expect(sanitizeRunSetup({ ...SETUP, circuitIndex: 42 }).ok).toBe(false);
    expect(sanitizeRunSetup({ ...SETUP, overdriveLevel: 7 }).ok).toBe(false);
    // every level the Tech Lab sells can be ranked and raced as a ghost
    for (const [field, id] of [['overdriveLevel', 'overdrive'], ['shieldsLevel', 'shields']]) {
      for (let level = 1; level <= CONFIG.UPGRADES[id].maxLevel; level++) {
        const setup = { ...SETUP, [field]: level };
        expect(sanitizeRunSetup(setup).ok, `${field} ${level}`).toBe(true);
        expect(checkRunSetup(setup).ok, `${field} ${level}`).toBe(true);
      }
    }
    expect(sanitizeRunSetup({ ...SETUP, laps: 0 }).ok).toBe(false);
    expect(sanitizeRunSetup({ ...SETUP, wingId: 'x'.repeat(99) }).ok).toBe(false);
    expect(sanitizeRunSetup(null).ok).toBe(false);
  });
});

describe('TimeTrialSim', () => {
  const recorded = recordRun(SETUP);

  it('finishes a lap with the autopilot', () => {
    expect(recorded.result.finished).toBe(true);
    expect(recorded.result.finishMs).toBeGreaterThan(10000);
    expect(recorded.result.lapTimesMs.length).toBe(1);
    expect(recorded.result.checkpoints.length).toBeGreaterThan(10);
  });

  it('replays a tape to the identical result (bit-exact on one engine)', () => {
    const encoded = recorded.tape.toBase64Url();
    const replay = new TimeTrialSim(SETUP).run(InputTape.fromBase64Url(encoded));
    expect(replay.finishMs).toBe(recorded.result.finishMs);
    expect(replay.stateHash).toBe(recorded.result.stateHash);
    expect(replay.sectorTimesMs).toEqual(recorded.result.sectorTimesMs);
  });

  it('is independent of a previous run on the shared spline', () => {
    new TimeTrialSim({ ...SETUP, circuitIndex: 5 }).run(recorded.tape);
    const again = new TimeTrialSim(SETUP).run(recorded.tape);
    expect(again.stateHash).toBe(recorded.result.stateHash);
  });

  it('does not leak events while running headless', () => {
    let seen = 0;
    const off = eventBus.on(Events.FLOATING_TEXT, () => seen++);
    new TimeTrialSim(SETUP).run(recorded.tape);
    off();
    expect(seen).toBe(0);
    // ...and the bus works again afterwards
    let after = 0;
    const off2 = eventBus.on(Events.FLOATING_TEXT, () => after++);
    eventBus.emit(Events.FLOATING_TEXT, 'x', '#fff');
    off2();
    expect(after).toBe(1);
  });

  it('a different car produces a different result', () => {
    const other = new TimeTrialSim({ ...SETUP, shipIndex: 3 }).run(recorded.tape);
    expect(other.stateHash).not.toBe(recorded.result.stateHash);
  });
});

describe('verifyRun', () => {
  const { tape, result } = recordRun(SETUP);

  it('accepts an honest claim', () => {
    const v = verifyRun(SETUP, tape, { finishMs: result.finishMs, checkpoints: result.checkpoints });
    expect(v.ok).toBe(true);
    expect(v.simulatedMs).toBe(result.finishMs);
  });

  it('rejects a faster claimed time', () => {
    const v = verifyRun(SETUP, tape, { finishMs: result.finishMs - 2000 });
    expect(v.ok).toBe(false);
    expect(v.reason).toMatch(/time mismatch/);
  });

  it('rejects a tape that does not reach the finish', () => {
    const short = new InputTape();
    const step = createStepInput();
    for (let i = 0; i < 600; i++) short.push(tape.read(i, step).steer, packFlags(step));
    const v = verifyRun(SETUP, short, { finishMs: result.finishMs });
    expect(v.ok).toBe(false);
    expect(v.reason).toMatch(/does not finish/);
  });

  it('rejects a forged trajectory', () => {
    const forged = result.checkpoints.map((c) => ({ ...c, s: c.s + 50 }));
    const v = verifyRun(SETUP, tape, { finishMs: result.finishMs, checkpoints: forged });
    expect(v.ok).toBe(false);
    expect(v.reason).toMatch(/trajectory/);
  });

  it('rejects a claim for a different car', () => {
    const v = verifyRun({ ...SETUP, shipIndex: 3 }, tape, { finishMs: result.finishMs });
    // Either it no longer finishes in the same time or not at all.
    expect(v.ok && v.simulatedMs === result.finishMs).toBe(false);
  });
});

describe('live PlayerVessel parity', () => {
  it('the live player step and the headless sim stay in lockstep', () => {
    // Configure the shared spline exactly like track.js does for the circuit.
    const circuit = getCircuitByIndex(SETUP.circuitIndex);
    const setup = {
      ...SETUP,
      shipIndex: playerVessel.shipIndex,
      wingId: saveSystem.getLoadout()?.wingId || 'stock_gt',
      shieldsLevel: saveSystem.getUpgradeLevel('shields'),
      overdriveLevel: saveSystem.getUpgradeLevel('overdrive')
    };
    const sim = new TimeTrialSim(setup);
    const { tape } = recordRun(setup, 60 * 20);

    trackSpline.configureCircuit(setup.circuitIndex, null, circuit.featureZones);
    withMutedEvents(() => {
      playerVessel.reset();
      const step = createStepInput();
      for (let i = 0; i < tape.length; i++) {
        tape.read(i, step);
        playerVessel.update(SIM_STEP, step.steer, step.boost, step.brake, step);
        sim.step(step);
        if (i % 60 === 0 || i === tape.length - 1) {
          expect(playerVessel.physics.s).toBe(sim.physics.s);
          expect(playerVessel.physics.d).toBe(sim.physics.d);
          expect(playerVessel.boostEnergy).toBe(sim.car.boostEnergy);
        }
      }
    });
  });
});
