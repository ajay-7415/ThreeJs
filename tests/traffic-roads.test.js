/** Traffic and pickups in the middle lane belong on the skyway, not inside or under it. */
import { describe, it, expect, beforeEach } from 'vitest';
import { obstacleManager } from '../src/entities/obstacles.js';
import { trackSpline } from '../src/math/spline3d.js';
import { CONFIG } from '../src/config/constants.js';

const HALF = CONFIG.PHYSICS.SKYWAY_HALF_WIDTH;
const things = () => [...obstacleManager.obstacles, ...obstacleManager.collectibles].filter((o) => o.active);

beforeEach(() => {
  trackSpline.clearCustomTrack();
  trackSpline.configureCircuit(0, null, [{ type: 'split', startS: 720, endS: 1020, upperY: 6.2 }]);
  obstacleManager.reset();
  obstacleManager.spawningEnabled = true;
});

describe('traffic at the skyway', () => {
  it('stays on the deck or clear of its sides, and never changes height in one step', () => {
    const seen = { up: 0, down: 0 };
    const last = new Map();
    for (let s = 480; s < 1000; s += 1) {
      obstacleManager.update(1 / 60, -s, 1.6);
      for (const o of things()) {
        const track = trackSpline.evaluateFrame(-o.z);
        const height = o.y - track.position.y;
        const before = last.get(o);
        if (before && Math.abs(before.z - o.z) < 2) expect(Math.abs(height - before.height)).toBeLessThan(0.3);
        last.set(o, { z: o.z, height });
        if (track.splitUpperY < 0.5) continue;
        const offset = Math.abs(o.x - track.position.x);
        if (offset <= HALF) {
          seen.up++;
          expect(height).toBeGreaterThanOrEqual(track.splitUpperY);
        } else {
          seen.down++;
          expect(offset).toBeGreaterThan(HALF + 1);
          expect(height).toBeLessThan(1.5);
        }
      }
    }
    expect(seen.up).toBeGreaterThan(100);
    expect(seen.down).toBeGreaterThan(100);
  });
});
