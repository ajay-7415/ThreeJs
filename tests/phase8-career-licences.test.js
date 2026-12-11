/**
 * Phase 8 (Expansion Phase 1) — Career licence tests: specs and telemetry evaluators.
 */

import { describe, it, expect } from 'vitest';
import {
  LICENCE_TESTS,
  LICENCE_IDS,
  LicenceId,
  MAX_TEST_SECONDS,
  evaluateLicenceTest,
  medalFor,
  bestMedal,
  hasLicence,
  getLicenceTest
} from '../src/career/licenceTests.js';
import { getCircuitById, CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';

/** Build samples at `hz` from a per-time state function. */
function track(durationSec, hz, stateAt) {
  const out = [];
  for (let i = 0; i <= durationSec * hz; i++) {
    const t = i / hz;
    out.push({ t, ...stateAt(t) });
  }
  return out;
}

describe('Licence test specs', () => {
  it('has the five onboarding tests, each 30 s or less, on real circuits', () => {
    expect(LICENCE_IDS).toEqual(['steer', 'boost', 'drift', 'air', 'weapons']);
    for (const test of LICENCE_TESTS) {
      expect(test.timeLimitSec).toBeLessThanOrEqual(MAX_TEST_SECONDS);
      expect(CIRCUIT_REGISTRY.some((c) => c.id === test.circuitId)).toBe(true);
      expect(getCircuitById(test.circuitId).id).toBe(test.circuitId);
      const { bronze, silver, gold } = test.thresholds;
      if (test.lowerIsBetter) {
        expect(gold).toBeLessThan(silver);
        expect(silver).toBeLessThan(bronze);
      } else {
        expect(gold).toBeGreaterThan(silver);
        expect(silver).toBeGreaterThan(bronze);
      }
    }
  });

  it('maps metric values to medals', () => {
    const steer = getLicenceTest(LicenceId.STEER);
    expect(medalFor(steer, 14)).toBe('gold');
    expect(medalFor(steer, 17)).toBe('silver');
    expect(medalFor(steer, 23)).toBe('bronze');
    expect(medalFor(steer, 26)).toBe(null);
    const drift = getLicenceTest(LicenceId.DRIFT);
    expect(medalFor(drift, 12.5)).toBe('gold');
    expect(medalFor(drift, 5)).toBe(null);
  });

  it('combines medals and checks licence ownership', () => {
    expect(bestMedal('bronze', 'gold')).toBe('gold');
    expect(bestMedal(null, 'silver')).toBe('silver');
    expect(bestMedal(undefined, null)).toBe(null);
    expect(hasLicence({ steer: 'silver' }, 'steer')).toBe(true);
    expect(hasLicence({ steer: 'silver' }, 'steer', 'gold')).toBe(false);
    expect(hasLicence({ steer: 'platinum' }, 'steer')).toBe(false);
    expect(hasLicence(null, 'steer')).toBe(false);
  });
});

describe('Licence evaluators', () => {
  it('steer: passes a clean slalom and fails when a gate is missed', () => {
    // 50 m/s, weaving through each gate centre.
    const gateD = (s) => [-5, 5, -5, 5, 0, -5][Math.min(5, Math.max(0, Math.round(s / 100) - 1))];
    const good = track(20, 30, (t) => ({ s: t * 50, d: gateD(t * 50) }));
    const res = evaluateLicenceTest('steer', good);
    expect(res.passed).toBe(true);
    expect(res.metric).toBeCloseTo(14, 1);
    expect(res.medal).toBe('gold');
    expect(res.details.gatesCleared).toBe(6);

    const centreOnly = track(20, 30, (t) => ({ s: t * 50, d: 0 }));
    const bad = evaluateLicenceTest('steer', centreOnly);
    expect(bad.passed).toBe(false);
    expect(bad.medal).toBe(null);
    expect(bad.details.gatesCleared).toBe(1);
  });

  it('boost: needs both top speed and the distance inside the limit', () => {
    const fast = track(20, 20, (t) => ({ s: t * 100, speed: t < 2 ? 60 : 115, boosting: true }));
    const r1 = evaluateLicenceTest('boost', fast);
    expect(r1.passed).toBe(true);
    expect(r1.medal).toBe('gold');

    const cruising = track(28, 20, (t) => ({ s: t * 70, speed: 70 }));
    const r2 = evaluateLicenceTest('boost', cruising);
    expect(r2.passed).toBe(false);
    expect(r2.reasons.some((r) => r.includes('top speed'))).toBe(true);
  });

  it('drift: accumulates drift time and ignores sample gaps', () => {
    const drifting = track(25, 10, (t) => ({ drifting: t < 9.5 }));
    const r = evaluateLicenceTest('drift', drifting);
    expect(r.passed).toBe(true);
    expect(r.metric).toBeCloseTo(9.5, 5);
    expect(r.medal).toBe('silver');

    // Two samples 20 s apart must not credit 20 s of drift.
    const gap = [{ t: 0, drifting: true }, { t: 20, drifting: false }];
    expect(evaluateLicenceTest('drift', gap).passed).toBe(false);
  });

  it('air: grades landings by pitch', () => {
    const jumps = (pitch) =>
      track(20, 10, (t) => ({
        airborne: (t > 3 && t < 5) || (t > 10 && t < 12),
        pitch: (t >= 5 && t < 5.2) || (t >= 12 && t < 12.2) ? pitch : 0
      }));
    const clean = evaluateLicenceTest('air', jumps(0.05));
    expect(clean.passed).toBe(true);
    expect(clean.medal).toBe('gold');
    expect(clean.details.landings).toBe(2);

    const nosedive = evaluateLicenceTest('air', jumps(0.6));
    expect(nosedive.passed).toBe(false);
    expect(nosedive.details.cleanLandings).toBe(0);
  });

  it('weapons: records the time all targets were down', () => {
    const r = evaluateLicenceTest('weapons', track(30, 10, (t) => ({ targetsDestroyed: Math.floor(t / 2) })));
    expect(r.passed).toBe(true);
    expect(r.metric).toBeCloseTo(16, 5);
    expect(r.medal).toBe('gold');
    const slow = evaluateLicenceTest('weapons', track(30, 10, (t) => ({ targetsDestroyed: Math.floor(t / 5) })));
    expect(slow.passed).toBe(false);
  });

  it('ignores samples past the time limit', () => {
    const late = track(40, 10, (t) => ({ targetsDestroyed: t >= 35 ? 8 : 0 }));
    expect(evaluateLicenceTest('weapons', late).passed).toBe(false);
  });

  it('tolerates garbage input', () => {
    for (const junk of [null, undefined, 42, 'x', [], [null, { t: 'a' }, { t: NaN }], [{ t: 5 }, { t: 1 }]]) {
      const r = evaluateLicenceTest('steer', junk);
      expect(r.passed).toBe(false);
      expect(r.medal).toBe(null);
    }
    expect(evaluateLicenceTest('nope', []).reasons).toEqual(['unknown test']);
  });
});
