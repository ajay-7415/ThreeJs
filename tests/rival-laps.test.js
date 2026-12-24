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

  it('main.js passes the laps of the race to the grid', () => {
    const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    expect(main).toContain('grandPrixGrid.reset(11, lapLength, race.laps);');
  });
});
