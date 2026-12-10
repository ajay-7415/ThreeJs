/**
 * Expansion Phase 3 — shared race rules (laps, sectors, finish, ranking).
 */

import { describe, it, expect } from 'vitest';
import {
  RaceProgressTracker,
  RaceEvent,
  interpolateCrossingTime,
  toMillis,
  formatRaceTime,
  formatDelta,
  cumulativeSectorDelta,
  rankCompetitors
} from '../shared/raceRules.js';

const STEP = 1 / 60;

/** Drive at constant speed and collect event masks. */
function drive(tracker, speed, steps, startS = 0) {
  const masks = [];
  let s = startS;
  for (let i = 0; i < steps; i++) {
    s += speed * STEP;
    masks.push(tracker.update(STEP, s));
  }
  return masks;
}

describe('interpolateCrossingTime', () => {
  it('places the crossing inside the step proportionally', () => {
    expect(interpolateCrossingTime(90, 110, 100, 5, 0.1)).toBeCloseTo(5.05, 10);
    expect(interpolateCrossingTime(100, 100, 100, 5, 0.1)).toBeCloseTo(5.1, 10);
    expect(interpolateCrossingTime(90, 110, 80, 5, 0.1)).toBe(5);
  });
});

describe('RaceProgressTracker', () => {
  it('times laps with sub-step precision at constant speed', () => {
    const t = new RaceProgressTracker({ lapLength: 1000, totalLaps: 2 });
    const masks = drive(t, 100, 1300); // 100 m/s => 10 s per lap
    expect(t.finished).toBe(true);
    expect(t.lapTimesMs).toEqual([10000, 10000]);
    expect(t.finishMs).toBe(20000);
    expect(t.bestLapMs).toBe(10000);
    expect(masks.filter((m) => m & RaceEvent.LAP).length).toBe(2);
    expect(masks.filter((m) => m & RaceEvent.FINISH).length).toBe(1);
    expect(masks[0] & RaceEvent.START).toBeTruthy();
  });

  it('records every sector, including several crossed in one step', () => {
    const t = new RaceProgressTracker({ lapLength: 300, totalLaps: 1, sectorsPerLap: 3 });
    // One giant step crosses all three sector lines and the finish.
    const mask = t.update(1.0, 301);
    expect(mask & RaceEvent.FINISH).toBeTruthy();
    expect(t.sectorTimesMs.length).toBe(3);
    expect(t.sectorTimesMs.reduce((a, b) => a + b, 0)).toBe(t.finishMs);
    expect(t.lapTimesMs).toEqual([t.finishMs]);
    expect(t.finishMs).toBe(997); // 300/301 of the 1 s step
  });

  it('is endless when totalLaps is 0 but still counts laps', () => {
    const t = new RaceProgressTracker({ lapLength: 500, totalLaps: 0 });
    drive(t, 100, 60 * 12);
    expect(t.finished).toBe(false);
    expect(t.lapTimesMs.length).toBe(2);
    expect(t.raceProgress).toBe(0);
    expect(t.raceDistance).toBe(Infinity);
  });

  it('ignores reversing and never double-counts a line', () => {
    const t = new RaceProgressTracker({ lapLength: 100, totalLaps: 3, sectorsPerLap: 1 });
    t.update(STEP, 105);
    t.update(STEP, 95);   // rolled back over the line
    t.update(STEP, 106);  // crosses again
    expect(t.lapTimesMs.length).toBe(1);
  });

  it('honours a start offset (grid behind the line)', () => {
    const t = new RaceProgressTracker({ lapLength: 1000, totalLaps: 1, startS: -50 });
    drive(t, 100, 60 * 10 + 2, -50);
    expect(t.finished).toBe(true);
    expect(t.finishMs).toBe(10000);
  });

  it('exposes display helpers and progress', () => {
    const t = new RaceProgressTracker({ lapLength: 1000, totalLaps: 2 });
    drive(t, 100, 60 * 5);
    expect(t.displayLap).toBe(1);
    expect(t.raceProgress).toBeCloseTo(0.25, 2);
    drive(t, 100, 60 * 20, t.lastS);
    expect(t.displayLap).toBe(2);
    const snap = t.snapshot();
    expect(snap.finished).toBe(true);
    expect(snap.lapTimesMs).not.toBe(t.lapTimesMs);
  });

  it('stops changing after the finish', () => {
    const t = new RaceProgressTracker({ lapLength: 100, totalLaps: 1 });
    drive(t, 100, 90);
    const finish = t.finishMs;
    expect(t.update(STEP, 10000)).toBe(RaceEvent.NONE);
    expect(t.finishMs).toBe(finish);
  });

  it('rejects invalid configuration', () => {
    expect(() => new RaceProgressTracker({ lapLength: 0, totalLaps: 1 })).toThrow(RangeError);
    expect(() => new RaceProgressTracker({ lapLength: 10, totalLaps: 1.5 })).toThrow(RangeError);
  });

  it('is deterministic for identical input streams', () => {
    const run = () => {
      const t = new RaceProgressTracker({ lapLength: 2400, totalLaps: 2 });
      let s = 0;
      for (let i = 0; i < 6000 && !t.finished; i++) {
        s += (90 + 30 * Math.sin(i * 0.01)) * STEP;
        t.update(STEP, s);
      }
      return t.snapshot();
    };
    expect(run()).toEqual(run());
  });
});

describe('formatting & comparisons', () => {
  it('formats times and deltas', () => {
    expect(formatRaceTime(83456)).toBe('1:23.456');
    expect(formatRaceTime(5)).toBe('0:00.005');
    expect(formatRaceTime(-1)).toBe('--:--.---');
    expect(formatDelta(-342)).toBe('-0.342');
    expect(formatDelta(1205)).toBe('+1.205');
    expect(toMillis(1.0005)).toBe(1001);
  });

  it('computes cumulative sector deltas against a reference', () => {
    const ref = [10000, 11000, 12000];
    expect(cumulativeSectorDelta(ref, 1, 20500)).toBe(-500);
    expect(cumulativeSectorDelta(ref, 5, 1)).toBe(null);
    expect(cumulativeSectorDelta(null, 0, 1)).toBe(null);
  });

  it('ranks finishers by time, then the field by distance, stable on ties', () => {
    const order = rankCompetitors([
      { finished: false, finishMs: 0, progressS: 2300 },
      { finished: true, finishMs: 61000, progressS: 4800 },
      { finished: true, finishMs: 60500, progressS: 4800 },
      { finished: false, finishMs: 0, progressS: 2300 },
      { finished: false, finishMs: 0, progressS: 4000 }
    ]);
    expect(order).toEqual([2, 1, 4, 0, 3]);
  });
});
