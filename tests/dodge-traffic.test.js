/** A dodge timed late gets the car past traffic it would otherwise hit, and is rewarded. */
import { describe, it, expect, afterEach } from 'vitest';
import { physicsSystem, PICKUP_BOOST } from '../src/systems/physics.js';
import { playerVessel } from '../src/entities/player.js';
import { obstacleManager } from '../src/entities/obstacles.js';
import { trackSpline } from '../src/math/spline3d.js';
import { CONFIG } from '../src/config/constants.js';
import { eventBus, Events } from '../src/core/eventBus.js';

const STEP = CONFIG.PHYSICS.STEP;

/**
 * Drive straight at a stopped obstacle; optionally dodge when it is `dodgeAt` metres away.
 * @returns {{ hit: boolean, perfect: number, gone: boolean }} gone: the obstacle was destroyed
 */
function approach(dodgeAt, protection = 0) {
  trackSpline.clearCustomTrack();
  trackSpline.configureCircuit(0, null, [{ type: 'pit', startS: 2000, endS: 2100, side: 1 }]);
  obstacleManager.reset();
  obstacleManager.spawningEnabled = false;
  physicsSystem.reset();
  playerVessel.reset(200, 0);
  playerVessel.boostEnergy = 20;
  playerVessel.physics.respawnProtection = protection;
  let perfect = 0;
  const off = eventBus.on(Events.PERFECT_DODGE, () => perfect++);

  const s = 260;
  const obs = obstacleManager.obstacles.find((o) => !o.forwardSpeed);
  const at = trackSpline.evaluateFrame(s).position;
  Object.assign(obs, { active: true, x: at.x, y: at.y + 0.75, z: at.z, prevX: at.x, prevY: at.y + 0.75, prevZ: at.z, hasGrazed: false, patrolSpeed: 0, forwardSpeed: 0 });

  let gone = false;
  for (let i = 0; i < 100; i++) {
    const gap = s - playerVessel.physics.s;
    if (gap > -10) gone = !obs.active; // further on it is recycled anyway
    physicsSystem.step(STEP, { steer: 0, boost: false, brake: false, dodge: dodgeAt !== null && gap < dodgeAt }, 1);
  }
  off();
  return { hit: playerVessel.shield < playerVessel.maxShield, perfect, gone };
}

afterEach(() => {
  obstacleManager.spawningEnabled = true;
  obstacleManager.reset();
});

describe('dodging traffic', () => {
  it('hits the obstacle without a dodge, passes it with a late one', () => {
    expect(approach(null)).toMatchObject({ hit: true, perfect: 0 });
    expect(approach(18)).toMatchObject({ hit: false, perfect: 1 });
  });

  it('pays more than a plain near miss, but less while boosting like every refill', () => {
    expect(PICKUP_BOOST.PERFECT_DODGE).toBeGreaterThan(PICKUP_BOOST.GRAZE);
  });

  it('an early dodge is safe but not a perfect one', () => {
    expect(approach(55)).toMatchObject({ hit: false, perfect: 0 });
  });

  it('passes through it without a crash while protected after a respawn', () => {
    expect(approach(null)).toEqual({ hit: true, perfect: 0, gone: true });
    expect(approach(null, 5)).toEqual({ hit: false, perfect: 0, gone: false });
  });
});
