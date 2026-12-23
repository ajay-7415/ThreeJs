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
import { EntityBatch, mergeParts, createPartsMaterial } from './entityBatch.js';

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

/** Body colours of the traffic cars. */
const CAR_PAINTS = [0xff007f, 0xff9900, 0x00ff66, 0x9933ff];

/** Side view of a traffic car's body. */
function createCarBodyGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-1.95, -0.10);
  shape.lineTo(-1.85, 0.08);
  shape.lineTo(-0.95, 0.16);
  shape.lineTo(-0.25, 0.48);
  shape.lineTo(0.65, 0.46);
  shape.lineTo(1.80, 0.22);
  shape.lineTo(1.95, -0.08);
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth: 1.72, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2 })
    .rotateY(Math.PI / 2).translate(-0.86, 0, 0);
}

function createEntityGeometries() {
  const body = createCarBodyGeometry();
  const wheel = new THREE.CylinderGeometry(0.35, 0.35, 0.26, 12).rotateZ(Math.PI / 2);
  const lamps = new THREE.BoxGeometry(1.75, 0.14, 0.08);
  const pylon = new THREE.CylinderGeometry(0.4, 0.5, 3.2, 8);
  const siren = new THREE.BoxGeometry(0.9, 0.2, 0.35);
  const dark = 0x0b101d;
  return {
    car: CAR_PAINTS.map((paint) => mergeParts([
      { geometry: body, color: paint, glow: 0.25, at: [0, 0.08, 0] },
      { geometry: new THREE.BoxGeometry(1.38, 0.28, 1.65), color: 0x050811, at: [0, 0.38, -0.05] },
      { geometry: new THREE.BoxGeometry(1.95, 0.08, 0.38), color: dark, at: [0, 0.56, 1.75] },
      { geometry: lamps, color: 0xff0055, glow: 1, at: [0, 0.16, 2.02] }, // tail lights, towards the player
      { geometry: lamps, color: 0xe0f8ff, glow: 1, at: [0, 0.12, -2.02] },
      { geometry: wheel, color: dark, at: [-0.98, -0.08, -1.25] },
      { geometry: wheel, color: dark, at: [0.98, -0.08, -1.25] },
      { geometry: wheel, color: dark, at: [-0.98, -0.08, 1.25] },
      { geometry: wheel, color: dark, at: [0.98, -0.08, 1.25] }
    ])),
    pylons: mergeParts([-4, 4].map((x) => ({ geometry: pylon, color: 0x1f2937, at: [x, 0, 0] }))),
    beam: new THREE.CylinderGeometry(0.12, 0.12, 8, 8).rotateZ(Math.PI / 2),
    drone: mergeParts([
      { geometry: new THREE.OctahedronGeometry(1.2, 0), color: 0x0f172a },
      { geometry: new THREE.SphereGeometry(0.35, 8, 8), color: 0xff0055, glow: 1, at: [0, 0, 0.8] }
    ]),
    barricade: mergeParts([
      { geometry: new THREE.BoxGeometry(4.2, 1.4, 1.4), color: 0x1e293b },
      { geometry: new THREE.BoxGeometry(4.24, 0.22, 1.44), color: 0xffaa00, glow: 1, at: [0, 0.15, 0] },
      { geometry: siren, color: 0xff0044, glow: 1, at: [-1.1, 0.8, 0] },
      { geometry: siren, color: 0x00a2ff, glow: 1, at: [1.1, 0.8, 0] }
    ]),
    orb: new THREE.IcosahedronGeometry(0.65, 2),
    boostPad: new THREE.PlaneGeometry(3.6, 6).rotateX(-Math.PI / 2),
    bullet: new THREE.CylinderGeometry(0.08, 0.08, 2.5, 6).rotateX(Math.PI / 2)
  };
}

/** Where a pooled object is; hidden until it is used. */
function createPlace() {
  const place = new THREE.Object3D();
  place.visible = false;
  return place;
}

class ObstacleManager {
  constructor() {
    this.batch = new EntityBatch();
    this.root = this.batch.root;
    /** Off in modes without traffic (Time Trial). Survives reset(). */
    this.spawningEnabled = true;

    // Pools (§1.2)
    this.obstacles = [];
    this.collectibles = [];
    this.playerLasers = [];

    this._allocatePools();
    this._addModels();

    this.spawnDistanceAhead = 260; // Spawn distance ahead of player
    this.lastSpawnZ = -FIRST_TRAFFIC;
    this.openLane = 1;
    this.openLaneZ = 0; // where it last changed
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
      const mesh = createPlace();
      const beam = type === EntityType.LASER_BARRIER ? new THREE.Object3D() : null; // turns by itself
      if (beam) mesh.add(beam);

      this.obstacles.push({
        mesh,
        beam,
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
      const mesh = createPlace();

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
      const mesh = createPlace();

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

  /** One model per kind of thing; traffic cars have one per paint. */
  _addModels() {
    const placesOf = (type) => [...this.obstacles, ...this.collectibles].filter((o) => o.type === type).map((o) => o.mesh);
    const parts = createPartsMaterial();
    const cars = placesOf(EntityType.RIVAL_CAR);
    const { car, pylons, beam, drone, barricade, orb, boostPad, bullet } = createEntityGeometries();
    car.forEach((geometry, paint) => {
      this.batch.addModel(geometry, parts, cars.filter((_, i) => i % car.length === paint));
    });
    this.batch.addModel(pylons, parts, placesOf(EntityType.LASER_BARRIER));
    this.batch.addModel(beam, new THREE.MeshBasicMaterial({ color: 0xff0055 }), this.obstacles.filter((o) => o.beam).map((o) => o.beam));
    this.batch.addModel(drone, parts, placesOf(EntityType.CYBER_DRONE));
    this.batch.addModel(barricade, parts, placesOf(EntityType.BARRICADE));
    const cyan = new THREE.MeshBasicMaterial({ color: 0x00ffff });
    this.batch.addModel(orb, cyan, placesOf(EntityType.ENERGY_ORB));
    this.batch.addModel(boostPad, new THREE.MeshBasicMaterial({ color: 0xff9900 }), placesOf(EntityType.BOOST_PAD));
    this.batch.addModel(bullet, cyan, this.playerLasers.map((o) => o.mesh));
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
    this.batch.sync();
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
    this.batch.sync();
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
        obs.beam.rotation.z += obs.rotationSpeed * dt * difficultyFactor;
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
