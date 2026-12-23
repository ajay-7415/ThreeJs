/**
 * Expansion Phase 3 — licence drill recorder and grading hand-off.
 */

import { describe, it, expect } from 'vitest';
import { LicenceRun, SAMPLE_EVERY_STEPS } from '../src/race/licenceRun.js';
import { LICENCE_TESTS, LicenceId, getLicenceTest } from '../src/career/licenceTests.js';
import { EventBus, Events } from '../src/core/eventBus.js';
import { CONFIG } from '../src/config/constants.js';
import { GAME_MODE_SPECS, LICENCE_MODE_ID } from '../src/modes/gameModes.js';
import { normalizeRaceConfig } from '../src/race/raceSession.js';

const STEP = CONFIG.PHYSICS.STEP;

function launchFor(id) {
  const t = getLicenceTest(id);
  return { kind: 'licence', testId: t.id, circuitId: t.circuitId, timeLimitSec: t.timeLimitSec, objective: t.objective, thresholds: t.thresholds, seed: 'x', shipId: 0 };
}

function car(speed) {
  return { physics: { s: 0, d: 0, pitch: 0, isDrifting: false, isAirborne: false }, forwardVelocity: speed, isBoosting: true };
}

describe('LicenceRun', () => {
  it('ends a distance drill when the finish distance is reached and grades it', () => {
    const bus = new EventBus();
    const run = new LicenceRun({ bus });
    const graded = [];
    run.onComplete = (e) => graded.push(e);
    let emitted = null;
    bus.on(Events.LICENCE_RESULT, (e) => { emitted = e; });

    const launch = launchFor(LicenceId.BOOST);
    run.start(launch);
    const c = car(150);
    let steps = 0;
    while (run.active && steps < 60 * 40) {
      c.physics.s += c.forwardVelocity * STEP;
      run.afterStep(STEP, c);
      steps++;
    }
    expect(run.active).toBe(false);
    expect(steps).toBe(Math.ceil(launch.objective.finishS / (150 * STEP)));
    expect(graded).toHaveLength(1);
    expect(emitted).toBe(graded[0]);
    expect(graded[0].testId).toBe(LicenceId.BOOST);
    expect(graded[0].passed).toBe(true);
    expect(graded[0].metric).toBeCloseTo(launch.objective.finishS / 150, 1);
    // samples every SAMPLE_EVERY_STEPS plus the final one
    expect(run.samples.length).toBe(Math.floor(steps / SAMPLE_EVERY_STEPS) + (steps % SAMPLE_EVERY_STEPS ? 1 : 0));
  });

  it('counts landings off ramps, not hops with the jump button or falls into a gap', () => {
    const run = new LicenceRun({ bus: new EventBus() });
    run.start(launchFor(LICENCE_TESTS.find((t) => t.objective.type === 'landings').id));
    const c = car(80);
    const fly = (airSource) => {
      Object.assign(c.physics, { isAirborne: true, airSource });
      run.afterStep(STEP, c);
      Object.assign(c.physics, { isAirborne: false, airSource: '' });
      run.afterStep(STEP, c);
    };
    fly('jump');
    fly('fall');
    expect(run.landings).toBe(0);
    fly('ramp');
    expect(run.landings).toBe(1);
  });

  it('runs drift drills to the time limit and fails a drill with no drifting', () => {
    const run = new LicenceRun({ bus: new EventBus() });
    const launch = launchFor(LicenceId.DRIFT);
    run.start(launch);
    const c = car(80);
    let steps = 0;
    while (run.active) { c.physics.s += 80 * STEP; run.afterStep(STEP, c); steps++; }
    expect(steps).toBe(Math.round(launch.timeLimitSec / STEP));
    expect(run.evaluation.passed).toBe(false);
    expect(run.evaluation.reasons.length).toBeGreaterThan(0);
  });

  it('counts destroyed targets only while active and ends when all are down', () => {
    const bus = new EventBus();
    const run = new LicenceRun({ bus });
    bus.emit(Events.DRONE_DESTROYED, 100); // before the drill: ignored
    const launch = launchFor(LicenceId.WEAPONS);
    run.start(launch);
    const c = car(90);
    for (let i = 0; i < launch.objective.targetCount; i++) {
      bus.emit(Events.DRONE_DESTROYED, 100);
      c.physics.s += 90 * STEP;
      run.afterStep(STEP, c);
    }
    expect(run.active).toBe(false);
    expect(run.samples.at(-1).targetsDestroyed).toBe(launch.objective.targetCount);
    bus.emit(Events.DRONE_DESTROYED, 100);
    expect(run.targetsDestroyed).toBe(launch.objective.targetCount);
  });

  it('finish() mid-drill grades what was done; stop() aborts without grading', () => {
    const run = new LicenceRun({ bus: new EventBus() });
    let calls = 0;
    run.onComplete = () => calls++;
    run.start(launchFor(LicenceId.STEER));
    run.afterStep(STEP, car(80));
    const e = run.finish();
    expect(e.passed).toBe(false);
    expect(run.finish()).toBe(e); // idempotent
    expect(calls).toBe(1);

    run.start(launchFor(LicenceId.STEER));
    run.stop();
    run.afterStep(STEP, car(80));
    expect(calls).toBe(1);
    expect(run.samples.length).toBe(0);
  });

  it('every shipped test has a sane time limit', () => {
    for (const t of LICENCE_TESTS) {
      const run = new LicenceRun({ bus: new EventBus() });
      run.start(launchFor(t.id));
      expect(run.timeLimit).toBeLessThanOrEqual(30);
      expect(run.timeLimit).toBeGreaterThan(0);
    }
  });
});

describe('licence mode', () => {
  it('is a hidden solo spec and accepts a traffic override', () => {
    const spec = GAME_MODE_SPECS[LICENCE_MODE_ID];
    expect(spec.hidden).toBe(true);
    expect(spec.hasRivals || spec.hasBoss || spec.hasLaps).toBe(false);
    const cfg = normalizeRaceConfig({ modeId: LICENCE_MODE_ID, traffic: true });
    expect(cfg).toMatchObject({ modeId: LICENCE_MODE_ID, laps: 0, traffic: true });
    expect(normalizeRaceConfig({}).traffic).toBeNull();
  });
});
