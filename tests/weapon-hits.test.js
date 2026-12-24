/** Shots of the equipped weapon hit traffic, drones and bosses. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { physicsSystem } from '../src/systems/physics.js';
import { weaponSystem } from '../src/systems/weaponSystem.js';
import { playerVessel } from '../src/entities/player.js';
import { obstacleManager, EntityType } from '../src/entities/obstacles.js';
import { bossManager, BossState } from '../src/entities/boss.js';
import { trackSpline } from '../src/math/spline3d.js';
import { eventBus, Events } from '../src/core/eventBus.js';
import { grandPrixGrid } from '../src/ai/grandPrixGrid.js';
import { gameModeDirector } from '../src/modes/gameModes.js';
import { CONFIG, GameModeId, WeaponId } from '../src/config/constants.js';

const { STEP } = CONFIG.PHYSICS;
const drive = { steer: 0, boost: false, brake: false };
let destroyed;
let off;

function reset() {
  playerVessel.reset();
  obstacleManager.reset();
  bossManager.reset();
  weaponSystem.reset();
  weaponSystem.setPrimaryWeapon(WeaponId.PLASMA_CANNONS);
  weaponSystem.setSecondaryWeapon(WeaponId.SWARM_MISSILES);
  physicsSystem.reset();
}

beforeEach(() => {
  trackSpline.clearCustomTrack();
  trackSpline.configureCircuit(0);
  gameModeDirector.setMode(GameModeId.BOSS_GAUNTLET); // no rival grid around the car
  obstacleManager.spawningEnabled = false;
  reset();
  step(2); // the car is on the road
  destroyed = 0;
  off = eventBus.on(Events.DRONE_DESTROYED, () => destroyed++);
});
afterEach(() => {
  off();
  gameModeDirector.setMode(GameModeId.GRAND_PRIX);
  obstacleManager.spawningEnabled = true;
  reset();
});

function step(count) {
  for (let i = 0; i < count; i++) physicsSystem.step(STEP + 1e-9, drive, 0);
}

/** Something on the road that does not move, `lane` metres to the right of the car's lane. */
function place(type, ahead, lane = 0) {
  const obs = obstacleManager.obstacles.find((o) => o.type === type && !o.active);
  const track = trackSpline.evaluateFrame(playerVessel.physics.s + ahead);
  Object.assign(obs, {
    active: true, health: type === EntityType.CYBER_DRONE ? 1 : 2, patrolSpeed: 0, forwardSpeed: 0, laneOffset: lane,
    x: track.position.x + lane, y: track.position.y + 1.2, z: -(playerVessel.physics.s + ahead)
  });
  return obs;
}
const drone = (ahead, lane) => place(EntityType.CYBER_DRONE, ahead, lane);

describe('shots hit what is in front of the car', () => {
  it('the plasma cannon destroys a drone and the bolt is used up', () => {
    const target = drone(45);
    expect(weaponSystem.firePrimary(playerVessel)).toBe(true);
    step(25);
    expect(target.active).toBe(false);
    expect(destroyed).toBe(1);
    expect(weaponSystem.primaryPool.some((b) => b.active)).toBe(false);
  });

  it('only the railgun goes through a target to the next one', () => {
    const shoot = (weapon) => {
      reset();
      step(2);
      const targets = [drone(40), drone(50)];
      weaponSystem.setPrimaryWeapon(weapon);
      weaponSystem.firePrimary(playerVessel);
      step(25);
      return targets.filter((t) => !t.active).length;
    };
    expect(shoot(WeaponId.PLASMA_CANNONS)).toBe(1);
    expect(shoot(WeaponId.HYPER_RAILGUN)).toBe(2);
  });

  it('a missile destroys the drone it was fired at', () => {
    const target = drone(45);
    weaponSystem.fireSecondary(playerVessel);
    step(40);
    expect(target.active).toBe(false);
  });

  it('a reused bolt does not hit what lies where its last flight ended', () => {
    weaponSystem.firePrimary(playerVessel);
    step(130); // flown out
    const behind = drone(-8);
    weaponSystem.firePrimary(playerVessel);
    step(2);
    expect(behind.active).toBe(true);
  });

  it('bolts damage the part of a boss that they pass under', () => {
    bossManager.spawn(playerVessel.position.z);
    bossManager.state = BossState.PHASE_1;
    bossManager.leftGenHealth = 0;
    bossManager.rightGenHealth = 0;
    const before = bossManager.coreHealth;
    for (let i = 0; i < 60; i++) {
      weaponSystem.firePrimary(playerVessel);
      step(1);
      const track = trackSpline.evaluateFrame(playerVessel.physics.s + 48);
      bossManager.position.set(track.position.x, track.position.y + 4.5, playerVessel.position.z - 48);
    }
    expect(bossManager.coreHealth).toBeLessThan(before);
  });
});

describe('which target a shot takes', () => {
  it('a bolt that reaches two targets in one step hits the nearer one', () => {
    // pool order must not decide: the far one comes first in the pool
    const far = drone(31.5);
    const near = drone(30);
    weaponSystem.firePrimary(playerVessel);
    step(25);
    expect([near.active, far.active]).toEqual([false, true]);
  });

  it('no shot hits a target behind the car', () => {
    const behind = place(EntityType.LASER_BARRIER, -0.6);
    behind.y += 2.6; // over the roof, so the car does not touch it
    weaponSystem.firePrimary(playerVessel);
    weaponSystem.fireSecondary(playerVessel);
    step(3);
    expect(behind.health).toBe(2);
  });
});

describe('homing missiles', () => {
  it('lock on to a target in the lane, and fly to it, where the road is off the world axis', () => {
    let s = 200;
    while (Math.abs(trackSpline.evaluateFrame(s).position.x) < 12) s += 5;
    const target = drone(0, 3);
    target.z = -(s + 40);
    target.x = trackSpline.evaluateFrame(s + 40).position.x + 3;
    const car = { physics: { s, d: 0, h: 0 }, position: playerVessel.position, meshGroup: playerVessel.meshGroup };
    weaponSystem.update(STEP, car, obstacleManager.obstacles);
    expect(weaponSystem.lockedTarget).toBe(target);
    weaponSystem.fireSecondary(car);
    expect(weaponSystem.missilePool[0].targetD).toBe(3);
  });
});
