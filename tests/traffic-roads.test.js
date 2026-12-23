/** Traffic and pickups in the middle lane belong on the skyway, not inside or under it. */
import { describe, it, expect, beforeEach } from 'vitest';
import { obstacleManager } from '../src/entities/obstacles.js';
import { trackSpline } from '../src/math/spline3d.js';
import { progressionEngine } from '../src/systems/progression.js';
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

describe('traffic at a gap', () => {
  it('hops over it, and nothing is placed at its edges', () => {
    trackSpline.configureCircuit(0, null, [{ type: 'gap', startS: 700, endS: 721 }]);
    obstacleManager.reset();
    let hops = 0;
    for (let s = 440; s < 720; s += 0.5) {
      obstacleManager.update(1 / 60, -s, 1.6);
      for (const o of things()) {
        const track = trackSpline.evaluateFrame(-o.z);
        const height = o.y - track.position.y;
        expect(height).toBeGreaterThan(0);
        if (o.forwardSpeed > 0) { if (track.gap > 0.3 && track.gap < 0.7) { hops++; expect(height).toBeGreaterThan(1.8); } }
        else expect(-o.z < 700 - 34 || -o.z > 721 + 24).toBe(true);
      }
    }
    expect(hops).toBeGreaterThan(5);
  });
});

describe('traffic rows', () => {
  it('always leave a lane open that can be reached from the last one, even at the highest density', () => {
    trackSpline.configureCircuit(0, null, [{ type: 'pit', startS: 2000, endS: 2100, side: 1 }]);
    const lane = (o) => Math.round(o.laneOffset / (CONFIG.PHYSICS.MAX_LANE_X * 0.65)) + 1;
    let changes = 0;
    for (const difficulty of [1, 1.6, 2.8]) {
      obstacleManager.reset();
      let last = null;
      for (let row = 0; row < 600; row++) {
        for (const o of things()) o.active = false;
        const z = -60 - (row * 22) / difficulty;
        obstacleManager._spawnPattern(z, difficulty);
        const blocked = obstacleManager.obstacles.filter((o) => o.active).map(lane);
        expect(blocked).not.toContain(obstacleManager.openLane);
        if (last && last.lane !== obstacleManager.openLane) {
          changes++;
          expect(Math.abs(last.lane - obstacleManager.openLane)).toBe(1);
          expect(last.since - z).toBeGreaterThanOrEqual(40);
          last.since = z;
        }
        last = { lane: obstacleManager.openLane, since: last ? last.since : 0 };
      }
    }
    expect(changes).toBeGreaterThan(200);
  });
});

describe('difficulty curve', () => {
  it('starts with free road and light traffic, then only ever gets harder, without jumps', () => {
    obstacleManager.reset();
    progressionEngine.reset();
    obstacleManager.update(1 / 60, 0, progressionEngine.difficultyFactor);
    expect(things().length).toBeGreaterThan(0);
    for (const o of things()) expect(-o.z).toBeGreaterThan(150);

    progressionEngine.configureForMode({ rotateCircuits: false, spawnBosses: false });
    let last = progressionEngine.difficultyFactor;
    expect(last).toBeLessThan(0.7);
    for (let t = 0; t < 30 * 60; t++) {
      progressionEngine.update(1, 50, 0);
      expect(progressionEngine.difficultyFactor).toBeGreaterThanOrEqual(last - 1e-9);
      expect(progressionEngine.difficultyFactor - last).toBeLessThan(0.02);
      last = progressionEngine.difficultyFactor;
    }
    expect(last).toBeCloseTo(2.8, 2);
  });
});
