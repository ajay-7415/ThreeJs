/** Endless runs: traffic always leaves a way through, and shields come back after clean driving. */
import { describe, it, expect, afterEach } from 'vitest';
import { obstacleManager } from '../src/entities/obstacles.js';
import { playerVessel } from '../src/entities/player.js';
import { progressionEngine } from '../src/systems/progression.js';
import { clearance } from '../src/systems/hitShapes.js';
import { trackSpline } from '../src/math/spline3d.js';
import { seededRng } from '../src/core/rng.js';
import { CONFIG } from '../src/config/constants.js';
import { GAME_MODE_SPECS } from '../src/modes/gameModes.js';
import { eventBus, Events } from '../src/core/eventBus.js';

const { STEP, BASE_SPEED, SKYWAY_HALF_WIDTH } = CONFIG.PHYSICS;

afterEach(() => {
  playerVessel.shieldRepair = null;
  playerVessel.reset();
  obstacleManager.reset();
  progressionEngine.reset();
});

/**
 * Follow every position a driver could be in who steers at half the car's sideways speed and
 * neither dodges nor jumps. Where none is left, the traffic was a wall.
 * @returns {number[]} where that happened (s)
 */
function wallsInTraffic(seed, minutes) {
  const CELL = 0.25;
  const CELLS = 101;
  const sideOf = (i) => (i - (CELLS - 1) / 2) * CELL;
  const stepCells = (CONFIG.PHYSICS.STEER_SPEED / 2) * STEP / CELL;
  const halfWidth = 1.35;

  trackSpline.clearCustomTrack();
  trackSpline.configureCircuit(0);
  seededRng.initRunSeed(seed);
  progressionEngine.configureForMode({ rotateCircuits: false, spawnBosses: false });
  progressionEngine.reset();
  obstacleManager.reset();
  obstacleManager.spawningEnabled = true;

  const walls = [];
  let open = new Array(CELLS).fill(true);
  let carried = 0;
  for (let step = 0; step < minutes * 60 / STEP; step++) {
    const s = step * STEP * BASE_SPEED;
    progressionEngine.update(STEP, BASE_SPEED, s);
    obstacleManager.update(STEP, -s, progressionEngine.difficultyFactor);
    carried += stepCells;
    const reach = Math.floor(carried);
    carried -= reach;
    const track = trackSpline.evaluateFrame(s);
    if (track.gap > 0) continue; // jumped, along with the traffic
    const near = obstacleManager.obstacles.filter((o) => o.active && Math.abs(-o.z - s) < 4);
    open = open.map((_, i) => {
      if (!open.slice(Math.max(0, i - reach), i + reach + 1).includes(true)) return false;
      const deck = Math.abs(sideOf(i)) <= SKYWAY_HALF_WIDTH ? track.splitUpperY : 0;
      const x = track.position.x + sideOf(i);
      const y = track.position.y + deck + 0.45;
      return near.every((o) => clearance(o, x - o.x, y - o.y, -s - o.z, halfWidth) > 0);
    });
    if (!open.includes(true)) {
      walls.push(Math.round(s));
      open.fill(true);
    }
  }
  return walls;
}

describe('traffic in an endless run', () => {
  it.each(['a', 'b', 'c'])('leaves a way through for five minutes, without a dodge or a jump (seed %s)', (seed) => {
    expect(wallsInTraffic(seed, 5)).toEqual([]);
  });
});

describe('shield self-repair', () => {
  const drive = (seconds) => { for (let i = 0; i < Math.round(seconds / STEP); i++) playerVessel.update(STEP, 0, false, false); };
  const { shieldRepair } = GAME_MODE_SPECS.OVERDRIVE_ENDLESS;

  it('starts after some seconds without a hit, and a new hit starts the wait again', () => {
    playerVessel.shieldRepair = shieldRepair;
    playerVessel.reset(200, 0);
    playerVessel.takeDamage(35);
    const hurt = playerVessel.shield;
    drive(shieldRepair.afterSeconds - 0.5);
    expect(playerVessel.shield).toBe(hurt);
    drive(3);
    expect(playerVessel.shield).toBeCloseTo(hurt + 2.5 * shieldRepair.perSecond, 0);

    playerVessel.takeDamage(35);
    const again = playerVessel.shield;
    drive(shieldRepair.afterSeconds - 0.5);
    expect(playerVessel.shield).toBe(again);
    drive(60);
    expect(playerVessel.shield).toBe(playerVessel.maxShield);
  });

  it('does not save a car that is hit three times in quick succession', () => {
    playerVessel.shieldRepair = shieldRepair;
    playerVessel.reset(200, 0);
    for (let hit = 0; hit < 3; hit++) {
      playerVessel.takeDamage(35);
      drive(3);
    }
    expect(playerVessel.shield).toBe(0);
  });

  it('is for endless runs only', () => {
    const others = Object.values(GAME_MODE_SPECS).filter((spec) => spec.id !== 'OVERDRIVE_ENDLESS');
    for (const spec of others) expect(spec.shieldRepair, spec.id).toBeUndefined();
    playerVessel.reset(200, 0);
    playerVessel.takeDamage(35);
    const hurt = playerVessel.shield;
    drive(20);
    expect(playerVessel.shield).toBe(hurt);
  });
});

describe('a new run', () => {
  it('starts without the combo of the last one on the screen', () => {
    const shown = [];
    const off = eventBus.on(Events.COMBO_UPDATE, (combo, progress) => shown.push([combo, progress]));
    eventBus.emit(Events.GRAZE_TRIGGER);
    expect(shown.at(-1)[0]).toBeGreaterThan(1);
    progressionEngine.reset();
    off();
    expect(shown.at(-1)).toEqual([1, 0]);
  });
});
