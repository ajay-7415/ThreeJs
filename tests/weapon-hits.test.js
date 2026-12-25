/** Shots of the equipped weapon hit traffic, drones and bosses. */
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { LICENCE_TESTS } from '../src/career/licenceTests.js';
import { SaveSystem } from '../src/core/save.js';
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

function step(count, difficulty = 0) {
  for (let i = 0; i < count; i++) physicsSystem.step(STEP + 1e-9, drive, difficulty);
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

describe('missiles from a boosting car', () => {
  /** A boss at its usual distance over the lane of the car, which drives at `speed`. */
  function damageAt(speed) {
    bossManager.spawn(playerVessel.position.z);
    bossManager.state = BossState.PHASE_2;
    bossManager.leftGenHealth = bossManager.rightGenHealth = 0;
    const follow = () => {
      const track = trackSpline.evaluateFrame(playerVessel.physics.s + bossManager.targetZDistance);
      bossManager.position.set(track.position.x, track.position.y + 4.5, playerVessel.position.z - bossManager.targetZDistance);
    };
    const hold = () => { playerVessel.forwardVelocity = playerVessel.physics.forwardVelocity = speed; };
    hold();
    follow();
    weaponSystem.fireSecondary(playerVessel);
    for (let i = 0; i < 150; i++) {
      hold();
      step(1);
      follow();
    }
    return bossManager.maxCoreHealth - bossManager.coreHealth;
  }

  it.each([CONFIG.PHYSICS.BASE_SPEED, 127])('reach a boss at %i m/s', (speed) => {
    expect(damageAt(speed)).toBeCloseTo(2 * CONFIG.WEAPONS[WeaponId.SWARM_MISSILES].damage);
  });
});

describe('rounds for the second weapon', () => {
  it('come back slowly, up to a full rack', () => {
    const seconds = (n) => { for (let i = 0; i < n * 10; i++) weaponSystem.update(0.1, playerVessel, []); };
    weaponSystem.fireSecondary(playerVessel);
    seconds(14);
    expect(weaponSystem.secondaryAmmo).toBe(5);
    seconds(2);
    expect(weaponSystem.secondaryAmmo).toBe(6);
    seconds(40);
    expect(weaponSystem.secondaryAmmo).toBe(6);
  });
});

describe('pulse mines', () => {
  /** Drops a mine with a grid rival `behind` metres back in the given lane, everyone else out of the way. */
  function mineAndRival(behind, lane = 0) {
    gameModeDirector.setMode(GameModeId.GRAND_PRIX);
    grandPrixGrid.setupRace();
    grandPrixGrid.rivals.forEach((r, i) => { r.s = playerVessel.physics.s + 400 + i * 30; });
    const rival = grandPrixGrid.rivals[0];
    Object.assign(rival, { s: playerVessel.physics.s - behind, d: lane, targetD: lane, h: 0, speed: 60 });
    weaponSystem.setSecondaryWeapon(WeaponId.PULSE_MINES);
    expect(weaponSystem.fireSecondary(playerVessel)).toBe(true);
    return rival;
  }
  const armed = () => weaponSystem.minePool.filter((m) => m.active).length;

  it('wreck a rival that drives over them, once', () => {
    const rival = mineAndRival(45);
    step(90);
    expect(rival.hitStunTimer).toBeGreaterThan(0);
    expect(rival.shield).toBe(40); // knocked out once and rebooted
    expect(armed()).toBe(0);
  });

  it('lie still until something comes near', () => {
    mineAndRival(400);
    step(90);
    expect(armed()).toBe(1);
  });

  it('do not go off before they are armed', () => {
    const rival = mineAndRival(5);
    step(20);
    expect(rival.hitStunTimer).toBe(0);
    expect(armed()).toBe(1);
  });

  it('destroy traffic that the car has passed', () => {
    const car = place(EntityType.RIVAL_CAR, -8, 3);
    car.forwardSpeed = 28;
    weaponSystem.setSecondaryWeapon(WeaponId.PULSE_MINES);
    weaponSystem.fireSecondary(playerVessel);
    step(26, 1);
    expect(car.active).toBe(false);
    expect(destroyed).toBe(1);
    expect(armed()).toBe(0);
  });

  it('are not set off by road blocks', () => {
    place(EntityType.BARRICADE, -4, 3);
    weaponSystem.setSecondaryWeapon(WeaponId.PULSE_MINES);
    weaponSystem.fireSecondary(playerVessel);
    weaponSystem.minePool[0].armTimer = 0;
    step(2);
    expect(armed()).toBe(1);
  });

  it('are gone after a restart', () => {
    mineAndRival(400);
    weaponSystem.reset();
    expect(armed()).toBe(0);
  });

  it('lie on the skyway when dropped from it', () => {
    const zone = trackSpline.featureZones.find((f) => f.type === 'split');
    const s = (zone.startS + zone.endS) / 2;
    const deck = trackSpline.evaluateFrame(s - 3.2).splitUpperY;
    weaponSystem.setSecondaryWeapon(WeaponId.PULSE_MINES);
    weaponSystem.fireSecondary({ physics: { s, d: 0, h: deck, onSkyway: true } });
    expect(deck).toBeGreaterThan(3);
    expect(weaponSystem.minePool[0].h).toBeCloseTo(deck + 0.15);
  });
});

describe('the phase lance', () => {
  const fire = () => {
    weaponSystem.setSecondaryWeapon(WeaponId.PHASE_LANCE);
    expect(weaponSystem.fireSecondary(playerVessel)).toBe(true);
  };

  it('destroys everything in the lane up to its range, and nothing beside or beyond it', () => {
    const inLane = [drone(30), place(EntityType.BARRICADE, 70), place(EntityType.RIVAL_CAR, 110)];
    const safe = [drone(50, 8), drone(200)];
    fire();
    step(3);
    expect(inLane.map((o) => o.active)).toEqual([false, false, false]);
    expect(safe.map((o) => o.active)).toEqual([true, true]);
    expect(destroyed).toBe(3);
  });

  it('stops doing damage when the beam goes out', () => {
    fire();
    step(40);
    const late = drone(40);
    step(3);
    expect(late.active).toBe(true);
  });

  it('is off after a restart', () => {
    fire();
    weaponSystem.reset();
    const target = drone(40);
    step(3);
    expect(target.active).toBe(true);
  });

  it('damages a boss once per shot, and not while the core is shielded', () => {
    const { damage } = CONFIG.WEAPONS[WeaponId.PHASE_LANCE];
    /** The boss stays ahead with the given part over the lane while the beam burns. */
    const burn = (offset) => {
      fire();
      for (let i = 0; i < 40; i++) {
        const track = trackSpline.evaluateFrame(playerVessel.physics.s + 78);
        bossManager.position.set(track.position.x - offset, track.position.y + 4.5, playerVessel.position.z - 78);
        step(1);
      }
      weaponSystem.secondaryCooldown = 0;
    };
    bossManager.spawn(playerVessel.position.z);
    bossManager.state = BossState.PHASE_1;
    burn(0);
    expect(bossManager.coreHealth).toBe(bossManager.maxCoreHealth);
    burn(-8.5);
    expect(bossManager.leftGenHealth).toBe(bossManager.maxGenHealth - damage);
    bossManager.leftGenHealth = bossManager.rightGenHealth = 0;
    bossManager.state = BossState.PHASE_2;
    burn(0);
    expect(bossManager.coreHealth).toBe(bossManager.maxCoreHealth - damage);
  });
});

describe('arc lightning', () => {
  const zap = (weapon = WeaponId.ARC_LIGHTNING) => {
    weaponSystem.setPrimaryWeapon(weapon);
    weaponSystem.firePrimary(playerVessel);
    step(25);
  };

  it('jumps from the target it hits to drones nearby, one after the other', () => {
    const chain = [drone(40), drone(46, 6), drone(54, 10)];
    const far = drone(90, 0);
    zap();
    expect(chain.map((o) => o.active)).toEqual([false, false, false]);
    expect(far.active).toBe(true);
    expect(destroyed).toBe(3);
  });

  it('is the only primary weapon that does', () => {
    const targets = [drone(40), drone(46, 6)];
    zap(WeaponId.PLASMA_CANNONS);
    expect(targets.map((o) => o.active)).toEqual([false, true]);
  });

  it('jumps to three more targets at most, and strikes each once', () => {
    const cars = [0, 5, 10, 15, 20].map((more) => place(EntityType.RIVAL_CAR, 40 + more, more ? 7 : 0));
    zap();
    expect(cars.map((o) => o.health < 2)).toEqual([true, true, true, true, false]);
    cars.slice(0, 4).forEach((o) => expect(o.health).toBeCloseTo(0.3));
  });

  it('does not jump to road blocks', () => {
    drone(40);
    const block = place(EntityType.BARRICADE, 44, 6);
    zap();
    expect(block.health).toBe(2);
  });
});

describe('choosing a weapon', () => {
  it('equips only what the driver owns', () => {
    expect(weaponSystem.requestWeapon('primary', WeaponId.HYPER_RAILGUN, false)).toBe(false);
    expect(weaponSystem.primaryWeaponId).toBe(WeaponId.PLASMA_CANNONS);
    expect(weaponSystem.requestWeapon('primary', WeaponId.HYPER_RAILGUN, true)).toBe(true);
    expect(weaponSystem.primaryWeaponId).toBe(WeaponId.HYPER_RAILGUN);
    // main.js cannot be loaded without a GPU, so its one line is checked as text
    expect(readFileSync('src/main.js', 'utf8')).toMatch(/requestWeapon\(slot, weaponId, saveSystem\.isWeaponUnlocked\(weaponId\)\)/);
  });

  it('steps through the second weapons the driver owns', () => {
    const owned = [WeaponId.SWARM_MISSILES, WeaponId.PHASE_LANCE];
    weaponSystem.setSecondaryWeapon(WeaponId.SWARM_MISSILES);
    weaponSystem.cycleSecondary((id) => owned.includes(id));
    expect(weaponSystem.secondaryWeaponId).toBe(WeaponId.PHASE_LANCE);
    weaponSystem.cycleSecondary((id) => owned.includes(id));
    expect(weaponSystem.secondaryWeaponId).toBe(WeaponId.SWARM_MISSILES);
  });

  it('a new driver owns the starting weapons and the one of the live-fire drill, and no other', () => {
    const owned = Object.values(WeaponId).filter((id) => new SaveSystem().isWeaponUnlocked(id));
    expect(owned.sort()).toEqual([WeaponId.PLASMA_CANNONS, WeaponId.SWARM_MISSILES]);
    const drill = LICENCE_TESTS.find((t) => t.objective.type === 'targets');
    expect(owned).toContain(drill.objective.weaponId);
  });
});

describe('range', () => {
  /** How far ahead of the start of its flight a shot of this weapon goes out (m). */
  const flight = (weapon) => {
    reset();
    step(2);
    weaponSystem.setPrimaryWeapon(weapon);
    weaponSystem.firePrimary(playerVessel);
    const bolt = weaponSystem.primaryPool[0];
    const from = bolt.s;
    while (bolt.active) step(1);
    return bolt.s - from;
  };

  it('the Tesla arc is short to mid range, but still reaches a boss from a boosting car', () => {
    const { projectileSpeed, range } = CONFIG.WEAPONS[WeaponId.ARC_LIGHTNING];
    const arc = flight(WeaponId.ARC_LIGHTNING);
    expect(arc).toBeLessThan(flight(WeaponId.PLASMA_CANNONS) / 2 + 1);
    expect((range / projectileSpeed) * (projectileSpeed - CONFIG.PHYSICS.BOOST_SPEED)).toBeGreaterThan(bossManager.targetZDistance);
  });
});
