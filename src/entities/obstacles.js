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
import { trackSpline } from '../math/spline3d.js';

// Pre-allocated scratch structures (§1.2 Zero Hot-Path Allocation)
const _obsTrackTransform = { x: 0, y: 0, deckHeight: 0, gap: 0, pitch: 0, yaw: 0, roll: 0 };
const _lanes = [0, 0, 0];
const _laneOffsets = [-1, 0, 1];

const { SKYWAY_HALF_WIDTH } = CONFIG.PHYSICS;
/** Room between traffic and the side of the skyway, on it or beside it (m). */
const DECK_MARGIN = 1.3;

/** Nothing is placed this close to a gap: drivers need the road there to jump and land (m). */
const CLEAR_BEFORE_GAP = 35;
const CLEAR_BEHIND_GAP = 25;
/** Free road after the start (m): about three seconds to get going. */
const FIRST_TRAFFIC = 150;
/** Road a driver needs to change one lane (m): the open lane never moves sooner, or further. */
const LANE_CHANGE_ROOM = 40;
/** Height of the hop with which traffic crosses a gap (m). */
const HOP_HEIGHT = 2.2;

/** Height of the surface that belongs to a lane offset: the skyway's when it runs there. */
const surfaceHeight = (track, offset) => (Math.abs(offset) <= SKYWAY_HALF_WIDTH ? track.deckHeight : 0);

/**
 * Keep patrolling traffic on its side of the skyway's edge, turning it round there.
 * @returns {number} height of the surface under it
 */
function patrolSurface(obs, track) {
  if (track.gap > 0) return 4 * HOP_HEIGHT * track.gap * (1 - track.gap);
  if (track.deckHeight <= 0) {
    obs.onDeck = Math.abs(obs.laneOffset) <= SKYWAY_HALF_WIDTH; // where it will be when a deck starts
    return 0;
  }
  const side = obs.laneOffset >= 0 ? 1 : -1;
  const edge = SKYWAY_HALF_WIDTH + (obs.onDeck ? -DECK_MARGIN : DECK_MARGIN);
  if (obs.onDeck ? Math.abs(obs.laneOffset) > edge : Math.abs(obs.laneOffset) < edge) {
    obs.laneOffset = side * edge;
    obs.patrolDir = obs.onDeck ? -side : side;
  }
  return obs.onDeck ? track.deckHeight : 0;
}

/** Height of an object's origin above the surface it stands on or hovers over (m). */
function standingHeight(type) {
  switch (type) {
    case EntityType.RIVAL_CAR: return 0.45;
    case EntityType.BARRICADE: return 0.75;
    case EntityType.BOOST_PAD: return 0.08;
    default: return 1.2;
  }
}

/** Put a pooled object on the road at its z and lane, without a trace of where it was. */
function placeOnTrack(obj, track, laneOffset) {
  obj.laneOffset = laneOffset;
  obj.x = obj.prevX = track.x + laneOffset;
  obj.y = obj.prevY = track.y + surfaceHeight(track, laneOffset) + standingHeight(obj.type);
  obj.prevZ = obj.z;
  obj.mesh.position.set(obj.x, obj.y, obj.z);
  obj.mesh.rotation.z = track.roll;
  obj.mesh.rotation.x = track.pitch;
}

export const EntityType = {
  RIVAL_CAR: 'RIVAL_CAR',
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
    /** Off in modes without traffic (Time Trial). Survives reset(). */
    this.spawningEnabled = true;

    // Pools (§1.2)
    this.obstacles = [];
    this.collectibles = [];
    this.playerLasers = [];

    // Shared Geometries & Materials
    this._initSharedAssets();
    this._allocatePools();

    this.spawnDistanceAhead = 260; // Spawn distance ahead of player
    this.lastSpawnZ = -FIRST_TRAFFIC;
    this.openLane = 1;
    this.openLaneZ = 0; // where it last changed
  }

  _initSharedAssets() {
    // Laser Barrier Material & Geo
    this.laserMat = new THREE.MeshBasicMaterial({ color: 0xff0055 });
    this.pylonMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.8 });
    this.laserBeamGeo = new THREE.CylinderGeometry(0.12, 0.12, 8, 8);
    this.laserBeamGeo.rotateZ(Math.PI / 2);
    this.pylonGeo = new THREE.CylinderGeometry(0.4, 0.5, 3.2, 8);

    // Rival Cyber-Racer Car Shared Geometries & Materials
    this.rivalChassisMat = new THREE.MeshStandardMaterial({ color: 0x0b101d, metalness: 0.85, roughness: 0.25 });
    this.rivalGlassMat = new THREE.MeshStandardMaterial({ color: 0x050811, metalness: 0.9, roughness: 0.1 });
    this.rivalTailMat = new THREE.MeshBasicMaterial({ color: 0xff0055 });
    this.rivalHeadlightMat = new THREE.MeshBasicMaterial({ color: 0xe0f8ff });
    this.rivalPaintMats = [
      new THREE.MeshStandardMaterial({ color: 0xff007f, metalness: 0.75, roughness: 0.2, emissive: 0xff0055, emissiveIntensity: 0.25 }),
      new THREE.MeshStandardMaterial({ color: 0xff9900, metalness: 0.75, roughness: 0.2, emissive: 0xff5500, emissiveIntensity: 0.25 }),
      new THREE.MeshStandardMaterial({ color: 0x00ff66, metalness: 0.75, roughness: 0.2, emissive: 0x00aa44, emissiveIntensity: 0.25 }),
      new THREE.MeshStandardMaterial({ color: 0x9933ff, metalness: 0.75, roughness: 0.2, emissive: 0x6600cc, emissiveIntensity: 0.25 }),
    ];
    // Sculpted Extruded Wedge Profile for Rival Cyber-Racer Cars
    const rivalShape = new THREE.Shape();
    rivalShape.moveTo(-1.95, -0.10);
    rivalShape.lineTo(-1.85, 0.08);
    rivalShape.lineTo(-0.95, 0.16);
    rivalShape.lineTo(-0.25, 0.48);
    rivalShape.lineTo(0.65, 0.46);
    rivalShape.lineTo(1.80, 0.22);
    rivalShape.lineTo(1.95, -0.08);
    rivalShape.closePath();
    this.rivalChassisGeo = new THREE.ExtrudeGeometry(rivalShape, {
      depth: 1.72,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.05,
      bevelSegments: 2
    });
    this.rivalChassisGeo.rotateY(Math.PI / 2);
    this.rivalChassisGeo.translate(-0.86, 0, 0);
    this.rivalCabinGeo = new THREE.BoxGeometry(1.38, 0.28, 1.65);
    this.rivalWingGeo = new THREE.BoxGeometry(1.95, 0.08, 0.38);
    this.rivalTailGeo = new THREE.BoxGeometry(1.75, 0.14, 0.08);
    this.rivalWheelGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.26, 12);
    this.rivalWheelGeo.rotateZ(Math.PI / 2);

    // Cyber Drone Material & Geo
    this.droneBodyMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.9, roughness: 0.2 });
    this.droneEyeMat = new THREE.MeshBasicMaterial({ color: 0xff0055 });
    this.droneGeo = new THREE.OctahedronGeometry(1.2, 0);
    this.droneEyeGeo = new THREE.SphereGeometry(0.35, 8, 8);

    // Police / Roadblock Interceptor Barricade Material & Geo
    this.wallMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.75, roughness: 0.28 });
    this.wallStripeMat = new THREE.MeshBasicMaterial({ color: 0xffaa00 });
    this.sirenRedMat = new THREE.MeshBasicMaterial({ color: 0xff0044 });
    this.sirenBlueMat = new THREE.MeshBasicMaterial({ color: 0x00a2ff });
    this.wallGeo = new THREE.BoxGeometry(4.2, 1.4, 1.4);
    this.wallStripeGeo = new THREE.BoxGeometry(4.24, 0.22, 1.44);
    this.sirenGeo = new THREE.BoxGeometry(0.9, 0.2, 0.35);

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
    // 1. Obstacles & Rival Cars Pool (40 pre-allocated entities)
    for (let i = 0; i < CONFIG.POOLS.OBSTACLES; i++) {
      let type;
      if (i % 2 === 0) {
        type = EntityType.RIVAL_CAR;
      } else if (i % 6 === 1) {
        type = EntityType.LASER_BARRIER;
      } else if (i % 6 === 3) {
        type = EntityType.CYBER_DRONE;
      } else {
        type = EntityType.BARRICADE;
      }
      const mesh = this._createObstacleMesh(type, i);
      mesh.visible = false;
      this.root.add(mesh);

      this.obstacles.push({
        mesh,
        type,
        active: false,
        x: 0,
        y: type === EntityType.RIVAL_CAR ? 0.45 : 1.1,
        z: 0,
        prevX: 0,
        prevY: type === EntityType.RIVAL_CAR ? 0.45 : 1.1,
        prevZ: 0,
        laneOffset: 0,
        forwardSpeed: type === EntityType.RIVAL_CAR ? 28 : 0,
        radius: type === EntityType.LASER_BARRIER ? 3.8 : (type === EntityType.RIVAL_CAR ? 1.55 : (type === EntityType.CYBER_DRONE ? 1.4 : 2.1)),
        width: 4.2,
        height: 2.0,
        patrolSpeed: (type === EntityType.CYBER_DRONE || type === EntityType.RIVAL_CAR) ? 2.4 : 0,
        patrolDir: 1,
        rotationSpeed: type === EntityType.LASER_BARRIER ? 1.8 : 0,
        health: type === EntityType.CYBER_DRONE ? 1 : 2,
        hasGrazed: false,
        hasOvertaken: false,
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

  _createObstacleMesh(type, idx = 0) {
    const group = new THREE.Group();

    if (type === EntityType.RIVAL_CAR) {
      const paintMat = this.rivalPaintMats[idx % this.rivalPaintMats.length];

      // Supercar Body
      const body = new THREE.Mesh(this.rivalChassisGeo, paintMat);
      body.position.y = 0.08;
      group.add(body);

      // Tinted Cockpit Cabin
      const cabin = new THREE.Mesh(this.rivalCabinGeo, this.rivalGlassMat);
      cabin.position.set(0, 0.38, -0.05);
      group.add(cabin);

      // Rear GT Wing Spoiler
      const wing = new THREE.Mesh(this.rivalWingGeo, this.rivalChassisMat);
      wing.position.set(0, 0.56, 1.75);
      group.add(wing);

      // Bright Neon Taillight Bar (+Z facing the player chasing from behind)
      const tail = new THREE.Mesh(this.rivalTailGeo, this.rivalTailMat);
      tail.position.set(0, 0.16, 2.02);
      const head = new THREE.Mesh(this.rivalTailGeo, this.rivalHeadlightMat);
      head.position.set(0, 0.12, -2.02);
      group.add(tail, head);

      // 4 Racing Wheels
      const wOffsets = [
        [-0.98, -0.08, -1.25],
        [0.98, -0.08, -1.25],
        [-0.98, -0.08, 1.25],
        [0.98, -0.08, 1.25]
      ];
      for (let i = 0; i < wOffsets.length; i++) {
        const w = new THREE.Mesh(this.rivalWheelGeo, this.rivalChassisMat);
        w.position.set(wOffsets[i][0], wOffsets[i][1], wOffsets[i][2]);
        group.add(w);
      }
    } else if (type === EntityType.LASER_BARRIER) {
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
      // Cyber Police Roadblock Barricade with Red/Blue Strobe Lightbars
      const wall = new THREE.Mesh(this.wallGeo, this.wallMat);
      const stripe = new THREE.Mesh(this.wallStripeGeo, this.wallStripeMat);
      stripe.position.y = 0.15;
      const sirenL = new THREE.Mesh(this.sirenGeo, this.sirenRedMat);
      sirenL.position.set(-1.1, 0.8, 0);
      const sirenR = new THREE.Mesh(this.sirenGeo, this.sirenBlueMat);
      sirenR.position.set(1.1, 0.8, 0);
      group.add(wall, stripe, sirenL, sirenR);
    }

    return group;
  }

  reset() {
    this.lastSpawnZ = -FIRST_TRAFFIC;
    this.openLane = 1;
    this.openLaneZ = 0; // where it last changed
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
    while (this.spawningEnabled && this.lastSpawnZ > playerZ - this.spawnDistanceAhead) {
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

      // Rival AI Race Car driving forward & changing lanes on the 3D highway
      if (obs.type === EntityType.RIVAL_CAR) {
        obs.z -= obs.forwardSpeed * dt * Math.min(1.5, difficultyFactor);
        const tInfo = trackManager.getTrackTransform(obs.z, _obsTrackTransform);
        obs.laneOffset += obs.patrolSpeed * obs.patrolDir * dt;
        const maxOffset = CONFIG.PHYSICS.MAX_LANE_X - 2.0;
        if (Math.abs(obs.laneOffset) > maxOffset) {
          obs.laneOffset = Math.sign(obs.laneOffset) * maxOffset;
          obs.patrolDir *= -1;
        }
        const surface = patrolSurface(obs, tInfo);
        obs.x = tInfo.x + obs.laneOffset;
        obs.y = tInfo.y + surface + 0.45;
        obs.mesh.rotation.z = tInfo.roll - obs.patrolDir * (obs.patrolSpeed > 0.5 ? 0.04 : 0);
        obs.mesh.rotation.x = tInfo.pitch;
        obs.mesh.rotation.y = tInfo.yaw - obs.patrolDir * (obs.patrolSpeed > 0.5 ? 0.05 : 0);
      } else if (obs.type === EntityType.CYBER_DRONE) {
        const tInfo = trackManager.getTrackTransform(obs.z, _obsTrackTransform);
        obs.laneOffset += obs.patrolSpeed * obs.patrolDir * dt * difficultyFactor;
        const maxOffset = CONFIG.PHYSICS.MAX_LANE_X - 2.2;
        if (Math.abs(obs.laneOffset) > maxOffset) {
          obs.laneOffset = Math.sign(obs.laneOffset) * maxOffset;
          obs.patrolDir *= -1;
        }
        const surface = patrolSurface(obs, tInfo);
        obs.x = tInfo.x + obs.laneOffset;
        obs.y = tInfo.y + surface + 1.2;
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

  /** After the road has changed course, put everything back on it. */
  realign() {
    for (const list of [this.obstacles, this.collectibles]) {
      for (const obj of list) {
        if (obj.active) placeOnTrack(obj, trackManager.getTrackTransform(obj.z, _obsTrackTransform), obj.laneOffset);
      }
    }
  }

  _spawnObstacleAt(laneOffset, trackInfo, z) {
    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      if (!obs.active) {
        obs.active = true;
        obs.onDeck = Math.abs(laneOffset) <= SKYWAY_HALF_WIDTH;
        obs.z = z;
        placeOnTrack(obs, trackInfo, laneOffset);
        obs.hasGrazed = false;
        obs.hasOvertaken = false;
        obs.health = obs.type === EntityType.CYBER_DRONE ? 1 : 2;
        obs.forwardSpeed = obs.type === EntityType.RIVAL_CAR ? seededRng.range(20, 34) : 0;
        obs.patrolSpeed = obs.type === EntityType.CYBER_DRONE
          ? seededRng.range(1.8, 3.6)
          : (obs.type === EntityType.RIVAL_CAR && seededRng.chance(0.55) ? seededRng.range(1.2, 2.8) : 0);
        obs.patrolDir = seededRng.chance(0.5) ? 1 : -1;
        obs.rotationSpeed = obs.type === EntityType.LASER_BARRIER ? seededRng.range(1.2, 2.6) : 0;
        obs.mesh.rotation.y = trackInfo.yaw;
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
        col.z = z;
        placeOnTrack(col, trackInfo, laneX - trackInfo.x);
        col.mesh.visible = true;
        return col;
      }
    }
    return null;
  }

  _spawnPattern(z, difficulty) {
    if (trackSpline.featureAhead('gap', Math.max(0, -z - CLEAR_BEHIND_GAP), CLEAR_BEHIND_GAP + CLEAR_BEFORE_GAP)) return;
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
    // the open lane is the previous one or its neighbour, with room in between to get there
    if (this.openLaneZ - z >= LANE_CHANGE_ROOM) {
      const next = Math.max(0, Math.min(2, this.openLane + seededRng.int(-1, 1)));
      if (next !== this.openLane) this.openLaneZ = z;
      this.openLane = next;
    }
    const openLane = this.openLane;
    const blocked1 = (openLane + 1) % 3;
    const blocked2 = (openLane + 2) % 3;

    // Always spawn primary obstacle in blocked1
    this._spawnObstacleAt(_laneOffsets[blocked1] * laneOffsetMag, trackInfo, z);

    // Phase 3+ Hyper Speed / Overdrive: Double-obstacle gate pattern (2 lanes blocked, 1 open)
    if (difficulty >= 1.45 && seededRng.chance(Math.min(0.55, (difficulty - 1.3) * 0.45))) {
      this._spawnObstacleAt(_laneOffsets[blocked2] * laneOffsetMag, trackInfo, z);
    }

    // Spawn Energy Orb or Boost Pad in the guaranteed solvable open lane
    if (seededRng.chance(0.72)) {
      this._spawnCollectibleAt(_lanes[openLane], trackInfo, z);
    }
  }
}

export const obstacleManager = new ObstacleManager();
