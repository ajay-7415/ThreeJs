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
import { trackManager } from './track.js';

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
        radius: type === EntityType.LASER_BARRIER ? 3.8 : (type === EntityType.CYBER_DRONE ? 1.4 : 2.2),
        width: 4.2,
        height: 2.5,
        patrolSpeed: type === EntityType.CYBER_DRONE ? (1.5 + Math.random() * 2) : 0,
        patrolDir: 1,
        rotationSpeed: type === EntityType.LASER_BARRIER ? (1.2 + Math.random() * 1.5) : 0,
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
        radius: isBoost ? 2.4 : 1.2,
      });
    }

    // 3. Player Lasers Pool (30 pre-allocated projectiles)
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

  spawnLaser(playerX, playerY, playerZ, cannonsLevel = 1) {
    const fireSingle = (offsetX, vx = 0) => {
      for (let i = 0; i < this.playerLasers.length; i++) {
        const laser = this.playerLasers[i];
        if (!laser.active) {
          laser.active = true;
          laser.x = playerX + offsetX;
          laser.y = playerY;
          laser.z = playerZ - 2;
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

      // Drone patrol movement
      if (obs.type === EntityType.CYBER_DRONE) {
        obs.x += obs.patrolSpeed * obs.patrolDir * dt * difficultyFactor;
        if (Math.abs(obs.x) > CONFIG.PHYSICS.MAX_LANE_X - 2) {
          obs.patrolDir *= -1;
        }
        obs.mesh.rotation.y += dt * 3.0;
        obs.mesh.rotation.x = Math.sin(performance.now() * 0.006) * 0.2;
      } else if (obs.type === EntityType.LASER_BARRIER) {
        const beam = obs.mesh.getObjectByName('beam');
        if (beam) {
          beam.rotation.z += obs.rotationSpeed * dt * difficultyFactor;
        }
      }

      obs.mesh.position.set(obs.x, obs.y, obs.z);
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
        col.mesh.position.y = 1.2 + Math.sin(performance.now() * 0.008 + col.z) * 0.3;
      }
      col.mesh.position.set(col.x, col.mesh.position.y, col.z);
    }

    // 4. Update Player Projectiles
    for (let i = 0; i < this.playerLasers.length; i++) {
      const b = this.playerLasers[i];
      if (!b.active) continue;

      b.z -= b.speed * dt;
      b.x += (b.vx || 0) * dt;
      b.mesh.position.z = b.z;
      b.mesh.position.x = b.x;

      // Deactivate if reached max range
      if (b.z < playerZ - 300) {
        b.active = false;
        b.mesh.visible = false;
      }
    }
  }

  _spawnPattern(z, difficulty) {
    const trackInfo = trackManager.getTrackTransform(z);
    const laneWidth = CONFIG.PHYSICS.MAX_LANE_X;
    const lanes = [
      trackInfo.x - laneWidth * 0.65,
      trackInfo.x,
      trackInfo.x + laneWidth * 0.65
    ];

    // Guarantee Solvable Patterns (§4.3)
    // Always leave at least one clear lane!
    const blockedLane = Math.floor(Math.random() * lanes.length);
    const freeLane = (blockedLane + 1) % lanes.length;

    // Spawn Obstacle in blocked lane
    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      if (!obs.active) {
        obs.active = true;
        obs.x = lanes[blockedLane];
        obs.y = trackInfo.y + 1.2;
        obs.z = z;
        obs.hasGrazed = false;
        obs.health = obs.type === EntityType.CYBER_DRONE ? 1 : 2;
        obs.patrolDir = Math.random() > 0.5 ? 1 : -1;
        obs.mesh.position.set(obs.x, obs.y, obs.z);
        obs.mesh.rotation.z = trackInfo.roll;
        obs.mesh.rotation.x = trackInfo.pitch;
        obs.mesh.visible = true;
        break;
      }
    }

    // Spawn Energy Orb or Boost Pad in open lane
    if (Math.random() > 0.35) {
      for (let i = 0; i < this.collectibles.length; i++) {
        const col = this.collectibles[i];
        if (!col.active) {
          col.active = true;
          col.x = lanes[freeLane];
          col.y = trackInfo.y + (col.type === EntityType.BOOST_PAD ? 0.08 : 1.2);
          col.z = z;
          col.mesh.position.set(col.x, col.y, col.z);
          col.mesh.rotation.z = trackInfo.roll;
          col.mesh.rotation.x = trackInfo.pitch;
          col.mesh.visible = true;
          break;
        }
      }
    }
  }
}

export const obstacleManager = new ObstacleManager();
