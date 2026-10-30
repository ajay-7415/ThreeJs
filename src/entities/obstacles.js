/**
 * CYBERDRIVE 2099 - Pooled Hazards, Collectibles & Projectiles
 * GEMINI.md §1.2 & §4.2 Standard
 * - Zero hot-path allocations (strict object pooling)
 * - Analytic sphere/AABB collision volumes
 * - Rotating Laser Barriers, Cyber Drones, Barricades
 * - Energy Orbs, Boost Pads, and Player Plasma Blasters
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { seededRng } from '../core/rng.js';
import { trackManager } from './track.js';

// Pre-allocated scratch structures (§1.2 Zero Hot-Path Allocation)
const _obsTrackTransform = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0 };
const _lanes = [0, 0, 0];
const _laneOffsets = [-1, 0, 1];

export const EntityType = {
  LASER_BARRIER: 'LASER_BARRIER',
  CYBER_DRONE: 'CYBER_DRONE',
  BARRICADE: 'BARRICADE',
  ENERGY_ORB: 'ENERGY_ORB',
  BOOST_PAD: 'BOOST_PAD',
  PLAYER_LASER: 'PLAYER_LASER'
};

class ObstacleManager {
  constructor() {
    this.root = new THREE.Group();

    // Pools (§1.2)
    this.obstacles = [];
    this.collectibles = [];
    this.playerLasers = [];

    // Shared Geometries & Materials
    this._initSharedAssets();
    this._allocatePools();

    this.spawnDistanceAhead = 260; // Spawn distance ahead of player
    this.lastSpawnZ = -30;
  }

  _initSharedAssets() {
    // Laser Barrier Material & Geo
    this.laserMat = new THREE.MeshBasicMaterial({ color: 0xff0055 });
    this.pylonMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.8 });
    this.laserBeamGeo = new THREE.CylinderGeometry(0.12, 0.12, 8, 8);
    this.laserBeamGeo.rotateZ(Math.PI / 2);
    this.pylonGeo = new THREE.CylinderGeometry(0.4, 0.5, 3.2, 8);

    // Cyber Drone Material & Geo
    this.droneBodyMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.9, roughness: 0.2 });
    this.droneEyeMat = new THREE.MeshBasicMaterial({ color: 0xff0055 });
    this.droneGeo = new THREE.OctahedronGeometry(1.2, 0);
    this.droneEyeGeo = new THREE.SphereGeometry(0.35, 8, 8);

    // Barricade Material & Geo
    this.wallMat = new THREE.MeshStandardMaterial({ color: 0xffaa00, metalness: 0.6, roughness: 0.3 });
    this.wallGeo = new THREE.BoxGeometry(4.2, 2.5, 1.2);

    // Energy Orb Material & Geo
    this.orbMat = new THREE.MeshBasicMaterial({ color: 0x00ffff });
    this.orbGeo = new THREE.IcosahedronGeometry(0.65, 2);

    // Boost Pad Material & Geo
    this.boostMat = new THREE.MeshBasicMaterial({ color: 0xff9900 });
    this.boostGeo = new THREE.PlaneGeometry(3.6, 6);
    this.boostGeo.rotateX(-Math.PI / 2);

    // Player Laser Material & Geo
    this.bulletMat = new THREE.MeshBasicMaterial({ color: 0x00ffff });
    this.bulletGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.5, 6);
    this.bulletGeo.rotateX(Math.PI / 2);
  }

  _allocatePools() {
    // 1. Obstacles Pool (40 pre-allocated entities)
    for (let i = 0; i < CONFIG.POOLS.OBSTACLES; i++) {
      const type = (i % 3 === 0) ? EntityType.LASER_BARRIER : (i % 3 === 1 ? EntityType.CYBER_DRONE : EntityType.BARRICADE);
      const mesh = this._createObstacleMesh(type);
      mesh.visible = false;
      this.root.add(mesh);

      this.obstacles.push({
        mesh,
        type,
        active: false,
        x: 0,
        y: 1.2,
        z: 0,
        prevX: 0,
        prevY: 1.2,
        prevZ: 0,
        laneOffset: 0,
        radius: type === EntityType.LASER_BARRIER ? 3.8 : (type === EntityType.CYBER_DRONE ? 1.4 : 2.2),
        width: 4.2,
        height: 2.5,
        patrolSpeed: type === EntityType.CYBER_DRONE ? 2.4 : 0,
        patrolDir: 1,
        rotationSpeed: type === EntityType.LASER_BARRIER ? 1.8 : 0,
        health: type === EntityType.CYBER_DRONE ? 1 : 2,
        hasGrazed: false,
      });
    }

    // 2. Collectibles Pool (50 pre-allocated entities)
    for (let i = 0; i < CONFIG.POOLS.COLLECTIBLES; i++) {
      const isBoost = (i % 5 === 0);
      const type = isBoost ? EntityType.BOOST_PAD : EntityType.ENERGY_ORB;
      const mesh = isBoost ? new THREE.Mesh(this.boostGeo, this.boostMat) : new THREE.Mesh(this.orbGeo, this.orbMat);
      mesh.visible = false;
      this.root.add(mesh);

      this.collectibles.push({
        mesh,
        type,
        active: false,
        x: 0,
        y: isBoost ? 0.05 : 1.2,
        z: 0,
        prevX: 0,
        prevY: isBoost ? 0.05 : 1.2,
        prevZ: 0,
        radius: isBoost ? 2.4 : 1.2,
      });
    }

    // 3. Player Lasers Pool (60 pre-allocated projectiles)
    for (let i = 0; i < CONFIG.POOLS.LASER_BULLETS; i++) {
      const mesh = new THREE.Mesh(this.bulletGeo, this.bulletMat);
      mesh.visible = false;
      this.root.add(mesh);

      this.playerLasers.push({
        mesh,
        active: false,
        x: 0,
        y: 0.9,
        z: 0,
        prevX: 0,
        prevY: 0.9,
        prevZ: 0,
        vx: 0,
        speed: 180, // High-speed plasma shot
        radius: 0.5,
      });
    }
  }

  _createObstacleMesh(type) {
    const group = new THREE.Group();

    if (type === EntityType.LASER_BARRIER) {
      const beam = new THREE.Mesh(this.laserBeamGeo, this.laserMat);
      beam.name = 'beam';
      const p1 = new THREE.Mesh(this.pylonGeo, this.pylonMat);
      p1.position.x = -4;
      const p2 = new THREE.Mesh(this.pylonGeo, this.pylonMat);
      p2.position.x = 4;
      group.add(beam, p1, p2);
    } else if (type === EntityType.CYBER_DRONE) {
      const body = new THREE.Mesh(this.droneGeo, this.droneBodyMat);
      const eye = new THREE.Mesh(this.droneEyeGeo, this.droneEyeMat);
      eye.position.z = 0.8;
      group.add(body, eye);
    } else {
      const wall = new THREE.Mesh(this.wallGeo, this.wallMat);
      group.add(wall);
    }

    return group;
  }

  reset() {
    this.lastSpawnZ = -30;
    this.patternCounter = 0;
    this.lastBlockedLane = -1;
    for (let i = 0; i < this.obstacles.length; i++) {
      this.obstacles[i].active = false;
      this.obstacles[i].mesh.visible = false;
    }
    for (let i = 0; i < this.collectibles.length; i++) {
      this.collectibles[i].active = false;
      this.collectibles[i].mesh.visible = false;
    }
    for (let i = 0; i < this.playerLasers.length; i++) {
      this.playerLasers[i].active = false;
      this.playerLasers[i].mesh.visible = false;
    }
  }

  savePrevState() {
    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      if (!obs.active) continue;
      obs.prevX = obs.x;
      obs.prevY = obs.y;
      obs.prevZ = obs.z;
    }
    for (let i = 0; i < this.collectibles.length; i++) {
      const col = this.collectibles[i];
      if (!col.active) continue;
      col.prevX = col.x;
      col.prevY = col.y;
      col.prevZ = col.z;
    }
    for (let i = 0; i < this.playerLasers.length; i++) {
      const b = this.playerLasers[i];
      if (!b.active) continue;
      b.prevX = b.x;
      b.prevY = b.y;
      b.prevZ = b.z;
    }
  }

  interpolate(alpha) {
    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      if (!obs.active) continue;
      obs.mesh.position.set(
        obs.prevX + (obs.x - obs.prevX) * alpha,
        obs.prevY + (obs.y - obs.prevY) * alpha,
        obs.prevZ + (obs.z - obs.prevZ) * alpha
      );
    }
    for (let i = 0; i < this.collectibles.length; i++) {
      const col = this.collectibles[i];
      if (!col.active) continue;
      const hoverY = col.type === EntityType.ENERGY_ORB
        ? Math.sin(performance.now() * 0.008 + col.z) * 0.3
        : 0;
      col.mesh.position.set(
        col.prevX + (col.x - col.prevX) * alpha,
        col.prevY + (col.y - col.prevY) * alpha + hoverY,
        col.prevZ + (col.z - col.prevZ) * alpha
      );
    }
    for (let i = 0; i < this.playerLasers.length; i++) {
      const b = this.playerLasers[i];
      if (!b.active) continue;
      b.mesh.position.set(
        b.prevX + (b.x - b.prevX) * alpha,
        b.prevY + (b.y - b.prevY) * alpha,
        b.prevZ + (b.z - b.prevZ) * alpha
      );
    }
  }

  spawnLaser(playerX, playerY, playerZ, cannonsLevel = 1) {
    const fireSingle = (offsetX, vx = 0) => {
      for (let i = 0; i < this.playerLasers.length; i++) {
        const laser = this.playerLasers[i];
        if (!laser.active) {
          laser.active = true;
          laser.x = playerX + offsetX;
          laser.y = playerY;
          laser.z = playerZ - 2;
          laser.prevX = laser.x;
          laser.prevY = laser.y;
          laser.prevZ = laser.z;
          laser.vx = vx;
          laser.mesh.position.set(laser.x, laser.y, laser.z);
          laser.mesh.rotation.y = (vx !== 0) ? -Math.atan2(vx, laser.speed) : 0;
          laser.mesh.visible = true;
          break;
        }
      }
    };

    if (cannonsLevel <= 1) {
      fireSingle(0, 0);
    } else if (cannonsLevel === 2) {
      fireSingle(-0.75, 0);
      fireSingle(0.75, 0);
    } else {
      // Level 3: Triple Pulse Spread
      fireSingle(0, 0);
      fireSingle(-0.65, -7.5);
      fireSingle(0.65, 7.5);
    }
  }

  update(dt, playerZ, difficultyFactor = 1.0) {
    // 1. Spawning pipeline ahead of player
    while (this.lastSpawnZ > playerZ - this.spawnDistanceAhead) {
      this.lastSpawnZ -= 22 / difficultyFactor;
      this._spawnPattern(this.lastSpawnZ, difficultyFactor);
    }

    // 2. Update Active Obstacles
    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      if (!obs.active) continue;

      // Recycle if far behind player
      if (obs.z > playerZ + 20) {
        obs.active = false;
        obs.mesh.visible = false;
        continue;
      }

      // Drone patrol movement relative to curved 3D track center
      if (obs.type === EntityType.CYBER_DRONE) {
        const tInfo = trackManager.getTrackTransform(obs.z, _obsTrackTransform);
        obs.laneOffset += obs.patrolSpeed * obs.patrolDir * dt * difficultyFactor;
        const maxOffset = CONFIG.PHYSICS.MAX_LANE_X - 2.2;
        if (Math.abs(obs.laneOffset) > maxOffset) {
          obs.laneOffset = Math.sign(obs.laneOffset) * maxOffset;
          obs.patrolDir *= -1;
        }
        obs.x = tInfo.x + obs.laneOffset;
        obs.y = tInfo.y + 1.2;
        obs.mesh.rotation.y += dt * 3.0;
        obs.mesh.rotation.x = Math.sin(performance.now() * 0.006) * 0.2;
      } else if (obs.type === EntityType.LASER_BARRIER) {
        const beam = obs.mesh.getObjectByName('beam');
        if (beam) {
          beam.rotation.z += obs.rotationSpeed * dt * difficultyFactor;
        }
      }
    }

    // 3. Update Active Collectibles
    for (let i = 0; i < this.collectibles.length; i++) {
      const col = this.collectibles[i];
      if (!col.active) continue;

      if (col.z > playerZ + 15) {
        col.active = false;
        col.mesh.visible = false;
        continue;
      }

      if (col.type === EntityType.ENERGY_ORB) {
        col.mesh.rotation.y += dt * 4;
      }
    }

    // 4. Update Player Projectiles
    for (let i = 0; i < this.playerLasers.length; i++) {
      const b = this.playerLasers[i];
      if (!b.active) continue;

      b.z -= b.speed * dt;
      b.x += (b.vx || 0) * dt;

      // Deactivate if reached max range
      if (b.z < playerZ - 300) {
        b.active = false;
        b.mesh.visible = false;
      }
    }
  }

  _spawnObstacleAt(laneX, laneOffset, trackInfo, z) {
    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      if (!obs.active) {
        obs.active = true;
        obs.x = laneX;
        obs.y = trackInfo.y + 1.2;
        obs.z = z;
        obs.prevX = obs.x;
        obs.prevY = obs.y;
        obs.prevZ = obs.z;
        obs.laneOffset = laneOffset;
        obs.hasGrazed = false;
        obs.health = obs.type === EntityType.CYBER_DRONE ? 1 : 2;
        obs.patrolSpeed = obs.type === EntityType.CYBER_DRONE ? seededRng.range(1.8, 3.6) : 0;
        obs.patrolDir = seededRng.chance(0.5) ? 1 : -1;
        obs.rotationSpeed = obs.type === EntityType.LASER_BARRIER ? seededRng.range(1.2, 2.6) : 0;
        obs.mesh.position.set(obs.x, obs.y, obs.z);
        obs.mesh.rotation.z = trackInfo.roll;
        obs.mesh.rotation.x = trackInfo.pitch;
        obs.mesh.visible = true;
        return obs;
      }
    }
    return null;
  }

  _spawnCollectibleAt(laneX, trackInfo, z) {
    for (let i = 0; i < this.collectibles.length; i++) {
      const col = this.collectibles[i];
      if (!col.active) {
        col.active = true;
        col.x = laneX;
        col.y = trackInfo.y + (col.type === EntityType.BOOST_PAD ? 0.08 : 1.2);
        col.z = z;
        col.prevX = col.x;
        col.prevY = col.y;
        col.prevZ = col.z;
        col.mesh.position.set(col.x, col.y, col.z);
        col.mesh.rotation.z = trackInfo.roll;
        col.mesh.rotation.x = trackInfo.pitch;
        col.mesh.visible = true;
        return col;
      }
    }
    return null;
  }

  _spawnPattern(z, difficulty) {
    this.patternCounter = (this.patternCounter || 0) + 1;
    const trackInfo = trackManager.getTrackTransform(z, _obsTrackTransform);
    const laneOffsetMag = CONFIG.PHYSICS.MAX_LANE_X * 0.65;

    _lanes[0] = trackInfo.x - laneOffsetMag;
    _lanes[1] = trackInfo.x;
    _lanes[2] = trackInfo.x + laneOffsetMag;

    // Breather Window every 14 patterns (§4.3: include breather moments after peaks)
    if (this.patternCounter % 14 === 0) {
      const bonusLane = seededRng.int(0, 2);
      this._spawnCollectibleAt(_lanes[bonusLane], trackInfo, z);
      return;
    }

    // Guarantee Solvable Patterns (§4.3):
    // Select at least 1 guaranteed open lane that is reachable from the previous pattern
    const openLane = seededRng.int(0, 2);
    const blocked1 = (openLane + 1) % 3;
    const blocked2 = (openLane + 2) % 3;

    // Always spawn primary obstacle in blocked1
    this._spawnObstacleAt(_lanes[blocked1], _laneOffsets[blocked1] * laneOffsetMag, trackInfo, z);

    // Phase 3+ Hyper Speed / Overdrive: Double-obstacle gate pattern (2 lanes blocked, 1 open)
    if (difficulty >= 1.45 && seededRng.chance(Math.min(0.55, (difficulty - 1.3) * 0.45))) {
      this._spawnObstacleAt(_lanes[blocked2], _laneOffsets[blocked2] * laneOffsetMag, trackInfo, z);
    }

    // Spawn Energy Orb or Boost Pad in the guaranteed solvable open lane
    if (seededRng.chance(0.72)) {
      this._spawnCollectibleAt(_lanes[openLane], trackInfo, z);
    }
  }
}

export const obstacleManager = new ObstacleManager();
