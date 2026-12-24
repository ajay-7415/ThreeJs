/**
 * CYBERDRIVE 2099 - Fixed Timestep Physics Simulation & Collision Broadphase
 * GEMINI.md §4.1 & §4.2 Standard
 * - 60 Hz fixed timestep accumulator loop with spiral-of-death clamp
 * - Analytic sphere & AABB collision tests (Zero triangle mesh tests)
 * - Near-miss graze detection with risk-reward rewards
 * - Projectile hit-testing & hit-stop kinetic micro-pauses
 */

import { clearance } from './hitShapes.js';
import * as THREE from 'three';
import { CONFIG, WeaponId } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { trackSpline } from '../math/spline3d.js';
import { playerVessel } from '../entities/player.js';
import { obstacleManager, EntityType } from '../entities/obstacles.js';
import { particleSystem } from '../entities/particles.js';
import { bossManager, BossState } from '../entities/boss.js';
import { inputSystem } from './input.js';
import { weaponSystem } from './weaponSystem.js';
import { grandPrixGrid } from '../ai/grandPrixGrid.js';
import { gameModeDirector } from '../modes/gameModes.js';
import { raceDirector } from './raceDirector.js';
import { raceSession } from '../race/raceSession.js';
import { licenceRun } from '../race/licenceRun.js';

/**
 * Boost refills from traffic and pickups (QA: holding boost never ran dry: pads,
 * orbs, passes and grazes refilled ~72 %/s against a 26 %/s drain). Smaller grants,
 * and only 30 % of them while the nitrous is burning, so the tank fills while
 * cruising and empties while boosting. Not used by the time-trial replay sim
 * (shared/simCore.js), which has no traffic or pickups.
 */
export const PICKUP_BOOST = Object.freeze({ PAD: 30, ORB: 6, OVERTAKE: 4, GRAZE: 5, PERFECT_DODGE: 8, WHILE_BOOSTING: 0.3 });

/** Hitbox of the player's car against traffic, relative to its radius: forgiving, and slimmer mid-dodge. */
const HITBOX_SCALE = 0.85;
const DODGE_HITBOX_SCALE = 0.6;

/** Arc lightning: further targets that one discharge jumps to. */
const MAX_CHAIN_JUMPS = 3;
/** What the current discharge has struck; at most MAX_CHAIN_JUMPS + 1 entries. */
const _struck = [];

/** Half the width of the phase lance's beam that counts for a hit (m). */
const LANCE_RADIUS = 0.6;
const _beamPoint = new THREE.Vector3();

/** Share of a grid rival's shield (of 100) that one point of weapon damage takes: a mine (4) breaks a full one. */
const RIVAL_SHIELD_PER_DAMAGE = 25;

/**
 * @param {{ isBoosting: boolean, rechargeBoost: (n: number) => void }} vessel
 * @param {number} amount
 */
export function pickupBoost(vessel, amount) {
  vessel.rechargeBoost(vessel.isBoosting ? amount * PICKUP_BOOST.WHILE_BOOSTING : amount);
}

/** Traffic cars and drones, as opposed to what stands on the road. */
const isVehicle = (obs) => obs.type === EntityType.RIVAL_CAR || obs.type === EntityType.CYBER_DRONE;

class PhysicsSystem {
  constructor() {
    this.accumulator = 0;
    this.timeScale = 1.0;
    this.hitStopTimer = 0; // Micro-pause on heavy impacts (§3.3)
  }

  reset() {
    this.accumulator = 0;
    this.timeScale = 1.0;
    this.hitStopTimer = 0;
  }

  detonateEmp() {
    if (!playerVessel.triggerEmp()) return false;

    const pX = playerVessel.position.x;
    const pY = playerVessel.position.y;
    const pZ = playerVessel.position.z;
    let clearedCount = 0;

    // 1. Vaporize all active obstacles within 95m radius
    for (let i = 0; i < obstacleManager.obstacles.length; i++) {
      const obs = obstacleManager.obstacles[i];
      if (!obs.active) continue;
      const dz = obs.z - pZ;
      if (dz <= 10 && dz >= -95) {
        obs.active = false;
        obs.mesh.visible = false;
        particleSystem.spawnExplosion(obs.x, obs.y, obs.z, 25);
        clearedCount++;
      }
    }

    // 2. Vaporize incoming Boss Plasma Bolts & damage Boss generators/core
    if (bossManager.state === BossState.PHASE_1 || bossManager.state === BossState.PHASE_2) {
      for (let i = 0; i < bossManager.bolts.length; i++) {
        const bolt = bossManager.bolts[i];
        if (bolt.active) {
          bolt.active = false;
          bolt.mesh.visible = false;
          particleSystem.spawnExplosion(bolt.x, bolt.y, bolt.z, 12);
          clearedCount++;
        }
      }
      if (bossManager.leftGenHealth > 0) bossManager.takeDamage('left_gen', 3);
      if (bossManager.rightGenHealth > 0) bossManager.takeDamage('right_gen', 3);
      if (bossManager.leftGenHealth === 0 && bossManager.rightGenHealth === 0) {
        bossManager.takeDamage('core', 5);
      }
    }

    if (clearedCount > 0) {
      eventBus.emit(Events.HAZARD_SMASHED, clearedCount * 350);
    }
    particleSystem.spawnExplosion(pX, pY, pZ - 12, 60);
    this.triggerHitStop(0.055);
    inputSystem.triggerHapticRumble(220, 0.85, 1.0);
    eventBus.emit(Events.HIT_MARKER);
    eventBus.emit(Events.FLOATING_TEXT, `EMP NOVA // ${clearedCount} VAPORIZED`, '#00ffff');
    return true;
  }

  triggerHitStop(durationSeconds = 0.045) {
    this.hitStopTimer = durationSeconds;
    this.timeScale = 0.05; // Drop game physics scale to crawl, not rendering
  }

  step(rawDt, inputActions, difficultyFactor) {
    // 1. Clamped Delta Time (§4.1)
    const clampedDt = Math.min(rawDt, 0.1);

    // 2. Hit-Stop Recovery
    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= clampedDt;
      if (this.hitStopTimer <= 0) {
        this.timeScale = 1.0;
      }
    }

    // 3. Accumulate with time scale
    this.accumulator += clampedDt * this.timeScale;

    // 4. Fixed Timestep Sub-stepping (§12)
    let steps = 0;
    const STEP = CONFIG.PHYSICS.STEP;
    const MAX_STEPS = CONFIG.PHYSICS.MAX_SUB_STEPS;

    const hasRivals = gameModeDirector.spec?.hasRivals;
    while (this.accumulator >= STEP && steps < MAX_STEPS) {
      steps++;
      if (hasRivals) grandPrixGrid.savePrevState();
      playerVessel.savePrevState();
      obstacleManager.savePrevState();
      this._fixedUpdate(STEP, inputActions, difficultyFactor);
      this.accumulator -= STEP;
    }
    if (steps > 0) inputSystem.clearTaps();

    // Spiral of death safeguard
    if (this.accumulator >= STEP) {
      this.accumulator %= STEP;
    }

    // Render Interpolation between previous and current fixed physics states (§4.1 & §12)
    const alpha = this.accumulator / STEP;
    playerVessel.interpolate(alpha, clampedDt);
    obstacleManager.interpolate(alpha);
    if (hasRivals) grandPrixGrid.interpolate(alpha, clampedDt);
    return alpha;
  }

  _fixedUpdate(dt, inputActions, difficulty) {
    // 1. Update Player Vessel Physics. While racing, the session records the step on the
    //    input tape and hands back the quantised inputs, so the live run equals its replay.
    const inputs = raceSession.captureInput(inputActions);
    playerVessel.update(
      dt,
      inputs.steer,
      inputs.boost,
      inputs.brake,
      inputs // carries pitchUp / pitchDown for in-air pitch control
    );
    raceSession.afterStep(dt, playerVessel.physics.s);
    licenceRun.afterStep(dt, playerVessel);

    // 2. Update Obstacle & Collectible Simulation
    weaponSystem.update(dt, playerVessel, obstacleManager.obstacles);
    if (gameModeDirector.spec && gameModeDirector.spec.hasRivals) {
      grandPrixGrid.update(dt, playerVessel, obstacleManager.obstacles);
    }
    raceDirector.update(dt, playerVessel.physics ? playerVessel.physics.isDrifting : false);
    obstacleManager.update(dt, playerVessel.position.z, difficulty);

    // 3. Collision Broadphase & Narrowphase Checks (§4.2)
    this._checkCollisions();
  }

  _checkCollisions() {
    const pX = playerVessel.position.x;
    const pY = playerVessel.position.y;
    const pZ = playerVessel.position.z;

    // Forgiving hitbox for fair deaths (§4.2)
    const pRadius = playerVessel.hitboxRadius * HITBOX_SCALE;
    const carHalfWidth = playerVessel.hitboxRadius * (playerVessel.physics.isDodging ? DODGE_HITBOX_SCALE : HITBOX_SCALE);

    // --- A. Player vs Collectibles ---
    for (let i = 0; i < obstacleManager.collectibles.length; i++) {
      const col = obstacleManager.collectibles[i];
      if (!col.active) continue;

      // Quantum Magnet tractor beam attraction (§4.3 Upgrade)
      if (playerVessel.magnetRadius > 0 && col.type === EntityType.ENERGY_ORB) {
        const mDz = col.z - pZ;
        if (mDz < 0 && mDz > -playerVessel.magnetRadius * 2.5) {
          const mDist = Math.hypot(col.x - pX, col.z - pZ);
          if (mDist < playerVessel.magnetRadius) {
            col.x += (pX - col.x) * 0.18;
            col.mesh.position.x = col.x;
          }
        }
      }

      // Broadphase: Z-distance check
      const dz = Math.abs(col.z - pZ);
      if (dz > 4) continue;

      const dx = col.x - pX;
      const dy = col.y - pY;
      const distSq = dx * dx + dy * dy + dz * dz;
      const hitDist = pRadius + col.radius;

      if (distSq < hitDist * hitDist) {
        col.active = false;
        col.mesh.visible = false;

        if (col.type === EntityType.BOOST_PAD) {
          pickupBoost(playerVessel, PICKUP_BOOST.PAD);
          playerVessel.rechargeEmp(20);
          playerVessel.forwardVelocity = Math.max(playerVessel.forwardVelocity, CONFIG.PHYSICS.BOOST_SPEED * 1.05);
          eventBus.emit(Events.BOOST_UPDATE, true);
          eventBus.emit(Events.SHAKE_CAMERA, 0.45);
          eventBus.emit(Events.FLOATING_TEXT, 'HYPERBOOST PAD!', '#ff9900');
        } else {
          pickupBoost(playerVessel, PICKUP_BOOST.ORB);
          playerVessel.rechargeEmp(14);
          eventBus.emit(Events.ORB_COLLECTED);
        }
      }
    }

    // --- B. Player vs Obstacles & Rival Race Cars ---
    // A car in a gap, or just put back on the road, passes through traffic: no crash, no reward.
    const isUntouchable = playerVessel.physics.isFalling || playerVessel.physics.respawnProtection > 0;
    for (let i = 0; i < obstacleManager.obstacles.length && !isUntouchable; i++) {
      const obs = obstacleManager.obstacles[i];
      if (!obs.active) continue;

      // 0. Rival Car Slipstream Drafting & Overtake Detection (§4.3 Racing Mechanics)
      if (obs.type === EntityType.RIVAL_CAR) {
        const signedDz = obs.z - pZ; // negative when rival is ahead of player
        if (signedDz < -4.0 && signedDz > -CONFIG.SCORING.SLIPSTREAM_DISTANCE && Math.abs(obs.x - pX) < 2.2) {
          // Slipstream draft: charge boost & EMP while tucked behind rival car
          if (!playerVessel.isBoosting) playerVessel.rechargeBoost(18 * CONFIG.PHYSICS.STEP);
          playerVessel.rechargeEmp(10 * CONFIG.PHYSICS.STEP);
        } else if (!obs.hasOvertaken && pZ < obs.z - 1.5) {
          obs.hasOvertaken = true;
          pickupBoost(playerVessel, PICKUP_BOOST.OVERTAKE);
          playerVessel.rechargeEmp(12);
          eventBus.emit(Events.CAR_OVERTAKEN);
          eventBus.emit(Events.FLOATING_TEXT, `OVERTAKE +${CONFIG.SCORING.OVERTAKE_POINTS}`, '#00ffff');
        }
      }

      const dz = Math.abs(obs.z - pZ);
      // Broadphase Z-window
      if (dz > 8) continue;

      const room = clearance(obs, pX - obs.x, pY - obs.y, pZ - obs.z, carHalfWidth);

      // 1. Direct Collision
      if (room <= 0) {
        // If player is at Mach 3 peak boost or invulnerable, smash through obstacle!
        if (playerVessel.isBoosting && playerVessel.forwardVelocity > 95) {
          obs.active = false;
          obs.mesh.visible = false;
          particleSystem.spawnExplosion(obs.x, obs.y, obs.z, 35);
          this.triggerHitStop(0.04);
          playerVessel.rechargeEmp(18);
          eventBus.emit(Events.HAZARD_SMASHED, 500);
          eventBus.emit(Events.HIT_MARKER);
          eventBus.emit(Events.FLOATING_TEXT, 'KINETIC RAM +500', '#ff007f');
          eventBus.emit(Events.SHAKE_CAMERA, 0.6);
          inputSystem.triggerHapticRumble(150, 0.6, 0.9);
        } else {
          // Player takes damage
          obs.active = false;
          obs.mesh.visible = false;
          particleSystem.spawnExplosion(pX, pY, pZ, 50);
          this.triggerHitStop(0.06);
          playerVessel.takeDamage(35);
          inputSystem.triggerHapticRumble(250, 0.9, 1.0);
        }
        continue;
      }

      // 2. Near-Miss Graze Detection (§4.3 Risk-Reward)
      if (!obs.hasGrazed && room < CONFIG.SCORING.GRAZE_DISTANCE) {
        obs.hasGrazed = true;
        pickupBoost(playerVessel, PICKUP_BOOST.GRAZE);
        playerVessel.rechargeEmp(22);
        playerVessel.triggerShieldImpact(0.4);
        eventBus.emit(Events.GRAZE_TRIGGER);
        inputSystem.triggerHapticRumble(60, 0.3, 0.2);
        if (playerVessel.physics.isEvading) {
          pickupBoost(playerVessel, PICKUP_BOOST.PERFECT_DODGE);
          playerVessel.triggerShieldImpact(1.0);
          eventBus.emit(Events.PERFECT_DODGE);
          eventBus.emit(Events.FLOATING_TEXT, `PERFECT DODGE +${PICKUP_BOOST.PERFECT_DODGE}% BOOST`, '#6fffd0');
        }
      }
    }

    // --- C. Player Projectiles vs Obstacles & Boss ---
    this._checkProjectileHits(weaponSystem.primaryPool);
    this._checkProjectileHits(weaponSystem.missilePool);
    this._checkMines();
    if (weaponSystem.lanceActiveTimer > 0) this._checkLance();

    // --- D. Boss Attacks vs Player Vessel ---
    if (bossManager.state === BossState.PHASE_1 || bossManager.state === BossState.PHASE_2) {
      // 1. Boss Plasma Bolts
      for (let i = 0; i < bossManager.bolts.length; i++) {
        const bolt = bossManager.bolts[i];
        if (!bolt.active) continue;

        const bdz = Math.abs(bolt.z - pZ);
        if (bdz > 4) continue;

        const bdx = bolt.x - pX;
        const bdy = bolt.y - pY;
        const distSq = bdx * bdx + bdy * bdy + bdz * bdz;

        if (distSq < (pRadius + bolt.radius) * (pRadius + bolt.radius)) {
          bolt.active = false;
          bolt.mesh.visible = false;
          particleSystem.spawnExplosion(bolt.x, bolt.y, bolt.z, 40);
          this.triggerHitStop(0.045);
          playerVessel.takeDamage(22);
          eventBus.emit(Events.SHAKE_CAMERA, 0.55);
          inputSystem.triggerHapticRumble(180, 0.7, 0.8);
        }
      }

      // 2. Phase 2 Sweeping Annihilation Laser
      if (bossManager.isSweeping) {
        const dz = Math.abs(pZ - bossManager.position.z);
        if (dz < 95) {
          const currentSweepAngle = (bossManager.sweepProgress * 2 - 1) * bossManager.sweepDir * 0.28;
          const beamXAtPlayer = bossManager.position.x + Math.sin(currentSweepAngle) * (pZ - bossManager.position.z);
          
          if (Math.abs(pX - beamXAtPlayer) < 2.4) {
            // If player is boosting with hyper-speed, allow safe dodge through
            if (!(playerVessel.isBoosting && playerVessel.forwardVelocity > 95)) {
              particleSystem.spawnExplosion(pX, pY, pZ, 25);
              playerVessel.takeDamage(1.2); // Rapid DOT while touching beam
              eventBus.emit(Events.SHAKE_CAMERA, 0.2);
            }
          }
        }
      }
    }
  }

  /**
   * Swept hit-test of the shots of one weapon slot (§4.2 Continuous Projectile Test).
   * @param {Array<any>} pool  weaponSystem.primaryPool or missilePool
   */
  _checkProjectileHits(pool) {
    for (let i = 0; i < pool.length; i++) {
      const b = pool[i];
      if (!b.active) continue;
      if (this._hitsBoss(b) || this._hitsObstacle(b)) {
        b.active = false;
        b.mesh.visible = false;
      }
    }
  }

  /** @returns {boolean} whether the shot is used up */
  _hitsBoss(b) {
    if (bossManager.state !== BossState.PHASE_1 && bossManager.state !== BossState.PHASE_2) return false;
    const { x, z } = b.mesh.position;
    const bossColliders = bossManager.getColliders();
    for (let k = 0; k < bossColliders.length; k++) {
      const col = bossColliders[k];
      // Bosses hover above the line of fire and guns cannot be aimed up, so height does not count.
      const bdz = col.z - Math.max(z, Math.min(col.z, b.prevZ));
      const bdx = col.x - x;
      const reach = b.radius + col.radius;
      if (bdx * bdx + bdz * bdz >= reach * reach) continue;

      this._damageBoss(col.part, b.damage);
      return true;
    }
    return false;
  }

  _damageBoss(part, damage) {
    bossManager.takeDamage(part, damage);
    playerVessel.rechargeEmp(6);
    this.triggerHitStop(0.025);
    eventBus.emit(Events.HIT_MARKER);
  }

  /** @returns {boolean} whether the shot is used up; a piercing one flies on */
  _hitsObstacle(b) {
    const { x, y, z } = b.mesh.position;
    let nearest = null;
    for (let j = 0; j < obstacleManager.obstacles.length; j++) {
      const obs = obstacleManager.obstacles[j];
      if (!obs.active || obs.z > playerVessel.position.z) continue; // gone, or behind the car

      const dz = obs.z - Math.max(z, Math.min(obs.z, b.prevZ));
      const dx = obs.x - x;
      const dy = obs.y - y;
      const reach = b.radius + obs.radius;
      if (dx * dx + dy * dy + dz * dz >= reach * reach) continue;

      if (b.piercing) this._damageObstacle(obs, b.damage, x, y, z);
      else if (!nearest || obs.z > nearest.z) nearest = obs;
    }
    if (!nearest) return false;
    this._damageObstacle(nearest, b.damage, x, y, z);
    if (b.chainRadius > 0) this._chainFrom(nearest, b.damage, b.chainRadius);
    return true;
  }

  /** The discharge jumps from car to drone, each time to the nearest one that it has not struck yet. */
  _chainFrom(first, damage, chainRadius) {
    _struck.length = 0;
    _struck.push(first);
    while (_struck.length <= MAX_CHAIN_JUMPS) {
      const from = _struck[_struck.length - 1];
      let next = null;
      let nextDistance = chainRadius;
      for (let j = 0; j < obstacleManager.obstacles.length; j++) {
        const obs = obstacleManager.obstacles[j];
        if (!obs.active || !isVehicle(obs) || obs.z > playerVessel.position.z || _struck.includes(obs)) continue;
        const distance = Math.hypot(obs.x - from.x, obs.y - from.y, obs.z - from.z);
        if (distance < nextDistance) {
          next = obs;
          nextDistance = distance;
        }
      }
      if (!next) return;
      this._damageObstacle(next, damage, next.x, next.y, next.z);
      _struck.push(next);
    }
  }

  /** The phase lance follows the road in the car's lane, at the height the car has over it, like the bolts do. */
  _checkLance() {
    const { damage, range } = CONFIG.WEAPONS[WeaponId.PHASE_LANCE];
    const { s, d, h } = playerVessel.physics;
    for (let j = 0; j < obstacleManager.obstacles.length; j++) {
      const obs = obstacleManager.obstacles[j];
      const ahead = playerVessel.position.z - obs.z;
      if (!obs.active || ahead < 0 || ahead > range) continue;
      trackSpline.trackToWorldSpace(s + ahead, d, h + 0.35, _beamPoint);
      if (Math.hypot(obs.x - _beamPoint.x, obs.y - _beamPoint.y) >= LANCE_RADIUS + obs.radius) continue;
      this._damageObstacle(obs, damage, obs.x, obs.y, obs.z);
    }

    // A boss survives the beam, so it is hurt once per shot instead of on every step.
    if (weaponSystem.lanceHitBoss) return;
    if (bossManager.state !== BossState.PHASE_1 && bossManager.state !== BossState.PHASE_2) return;
    const colliders = bossManager.getColliders();
    for (let k = 0; k < colliders.length; k++) {
      const col = colliders[k];
      if (col.part === 'core' && bossManager.state === BossState.PHASE_1) continue; // shielded: the beam waits for a generator
      const ahead = playerVessel.position.z - col.z;
      if (ahead < 0 || ahead > range) continue;
      trackSpline.trackToWorldSpace(s + ahead, d, h, _beamPoint);
      if (Math.abs(col.x - _beamPoint.x) >= LANCE_RADIUS + col.radius) continue; // height does not count, as for bolts
      weaponSystem.lanceHitBoss = true;
      this._damageBoss(col.part, damage);
      return;
    }
  }

  /** An armed mine goes off when a car or drone comes into its blast radius, and hits everything in it. */
  _checkMines() {
    for (let i = 0; i < weaponSystem.minePool.length; i++) {
      const mine = weaponSystem.minePool[i];
      if (!mine.active || mine.armTimer > 0 || !this._somethingNearMine(mine)) continue;
      const { x, y, z } = mine.mesh.position;
      mine.active = false;
      mine.mesh.visible = false;
      particleSystem.spawnExplosion(x, y, z, 40);
      for (let j = 0; j < obstacleManager.obstacles.length; j++) {
        const obs = obstacleManager.obstacles[j];
        if (this._inBlast(mine, obs)) this._damageObstacle(obs, mine.damage, obs.x, obs.y, obs.z);
      }
      if (!gameModeDirector.spec?.hasRivals) continue;
      for (let j = 0; j < grandPrixGrid.rivals.length; j++) {
        const rival = grandPrixGrid.rivals[j];
        if (this._rivalInBlast(mine, rival)) this._damageRival(rival, mine.damage);
      }
    }
  }

  _somethingNearMine(mine) {
    for (let j = 0; j < obstacleManager.obstacles.length; j++) {
      const obs = obstacleManager.obstacles[j];
      if (isVehicle(obs) && this._inBlast(mine, obs)) return true;
    }
    if (!gameModeDirector.spec?.hasRivals) return false;
    for (let j = 0; j < grandPrixGrid.rivals.length; j++) {
      if (this._rivalInBlast(mine, grandPrixGrid.rivals[j])) return true;
    }
    return false;
  }

  _inBlast(mine, obs) {
    if (!obs.active) return false;
    const { x, y, z } = mine.mesh.position;
    return Math.hypot(obs.x - x, obs.y - y, obs.z - z) < mine.blastRadius;
  }

  _rivalInBlast(mine, rival) {
    return !rival.isFinished && Math.hypot(rival.s - mine.s, rival.d - mine.d, rival.h - mine.h) < mine.blastRadius;
  }

  /** Weapon damage to a racer of the grid, who spins out when the shield breaks. */
  _damageRival(rival, damage) {
    rival.takeDamage(damage * RIVAL_SHIELD_PER_DAMAGE);
    particleSystem.spawnExplosion(rival.root.position.x, rival.root.position.y, rival.root.position.z, 20);
    eventBus.emit(Events.HIT_MARKER);
  }

  /** Weapon damage to traffic or a hazard; sparks fly at x, y, z when it holds. */
  _damageObstacle(obs, damage, x, y, z) {
    obs.health -= damage;
    eventBus.emit(Events.HIT_MARKER);
    if (obs.health > 0) {
      particleSystem.spawnExplosion(x, y, z, 8);
      return;
    }
    obs.active = false;
    obs.mesh.visible = false;
    particleSystem.spawnExplosion(obs.x, obs.y, obs.z, 30);
    this.triggerHitStop(0.035);
    playerVessel.rechargeEmp(16);
    eventBus.emit(Events.DRONE_DESTROYED, CONFIG.SCORING.DRONE_POINTS);
    eventBus.emit(Events.FLOATING_TEXT, `+${CONFIG.SCORING.DRONE_POINTS} TARGET DOWN`, '#00ff66');
  }
}

export const physicsSystem = new PhysicsSystem();
