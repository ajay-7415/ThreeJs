/** Rivals drive as many laps as the race has. */
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach } from 'vitest';
import { GrandPrixGrid } from '../src/ai/grandPrixGrid.js';
import { trackSpline } from '../src/math/spline3d.js';
import { CONFIG } from '../src/config/constants.js';

const { STEP } = CONFIG.PHYSICS;
const LAP = 2400;

beforeEach(() => {
  trackSpline.clearCustomTrack();
  trackSpline.configureCircuit(0);
});

/** A rival that has just driven `laps` laps of a race over `raceLaps`. */
function rivalAfter(laps, raceLaps) {
  const grid = new GrandPrixGrid();
  grid.reset(11, LAP, raceLaps);
  const rival = grid.rivals[0];
  rival.s = laps * LAP - 5;
  rival.currentLap = laps;
  rival.speed = 60;
  for (let i = 0; i < 5 / STEP; i++) rival.update(STEP, 0, [], LAP);
  return rival;
}

describe('laps of the rivals', () => {
  it.each([[3, 0], [12, 0], [3, 4], [1, 2]])('after lap %i of %i (0 = endless) they drive on', (laps, raceLaps) => {
    const rival = rivalAfter(laps, raceLaps);
    expect(rival.isFinished).toBe(false);
    expect(rival.speed).toBeGreaterThan(40);
  });

  it.each([[2, 2], [3, 3], [4, 4]])('after lap %i of %i they roll out', (laps, raceLaps) => {
    const rival = rivalAfter(laps, raceLaps);
    expect(rival.isFinished).toBe(true);
    expect(rival.speed).toBeLessThan(1);
  });

  it('they keep their finishing order while they roll out', () => {
    const grid = new GrandPrixGrid();
    grid.reset(11, LAP, 2);
    const [first, second] = grid.rivals;
    Object.assign(first, { s: 2 * LAP - 5, currentLap: 2, speed: 50 });
    Object.assign(second, { s: 2 * LAP - 30, currentLap: 2, speed: 95 });
    const player = { physics: { s: 0, d: 0, h: 0 }, forwardVelocity: 60, lateralVelocity: 0 };
    const finished = [];
    for (let i = 0; i < 5 / STEP; i++) {
      grid.update(STEP, player, []);
      for (const rival of [first, second]) if (rival.isFinished && !finished.includes(rival)) finished.push(rival);
    }
    expect(finished.map((r) => r.id)).toEqual([first.id, second.id]);
    expect([first.rank, second.rank]).toEqual([1, 2]);
    expect(second.gapSeconds).toBeGreaterThan(0.05);
    expect(second.gapSeconds).toBeLessThan(1);
  });

  it('main.js passes the laps of the race to the grid', () => {
    const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    expect(main).toContain('grandPrixGrid.reset(11, lapLength, race.laps);');
  });
});
