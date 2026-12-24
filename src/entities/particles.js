/**
 * CYBERDRIVE 2099 - GPU High-Performance Particle Engine
 * GEMINI.md §1.2 & §3.3 Standard
 * - Zero hot-path allocations (pre-allocated Float32Array point buffers)
 * - Plasma thruster exhaust sparks
 * - Supersonic warp velocity streaks
 * - Coloured bursts: explosion debris, dodge trails, landing dust and scrape sparks
 * - Dynamic particle caps based on adaptive quality tier
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';

/** Y coordinate for dead / unspawned pooled particles: far below anything visible. */
export const PARKED_Y = -1e5;

const SPRITE_SIZE = 32;

/** Soft round dot; without it points are drawn as hard squares. */
function createDotTexture() {
  const data = new Uint8Array(SPRITE_SIZE * SPRITE_SIZE * 4);
  const mid = (SPRITE_SIZE - 1) / 2;
  for (let i = 0; i < SPRITE_SIZE * SPRITE_SIZE; i++) {
    const r = Math.hypot((i % SPRITE_SIZE) - mid, Math.floor(i / SPRITE_SIZE) - mid) / mid;
    const v = Math.round(255 * Math.max(0, 1 - r) ** 1.4);
    data.fill(v, i * 4, i * 4 + 4);
  }
  const texture = new THREE.DataTexture(data, SPRITE_SIZE, SPRITE_SIZE);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Distance from the camera (m) at which a particle is gone, and at which it is fully there. */
const NEAR_FADE = [4.5, 9];
/** Largest dot, as a share of the picture's height. */
const MAX_DOT = 0.045;

/**
 * Additive dots that never cover the view: the road behind the car runs straight into the
 * camera, so without this every spark ends as a blurred ball in front of it.
 * @param {THREE.PointsMaterialParameters} parameters
 */
function createDotMaterial(parameters) {
  const material = new THREE.PointsMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, ...parameters });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vNear;')
      .replace('#include <logdepthbuf_vertex>', `
        vNear = smoothstep(${NEAR_FADE[0].toFixed(1)}, ${NEAR_FADE[1].toFixed(1)}, -mvPosition.z);
        gl_PointSize = vNear > 0.0 ? min(gl_PointSize, scale * ${(MAX_DOT * 2).toFixed(3)}) : 0.0;
        #include <logdepthbuf_vertex>`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vNear;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vNear;');
  };
  material.customProgramCacheKey = () => 'near-faded-dots';
  return material;
}

/** Colours for `burst`. */
export const BurstColor = Object.freeze({
  EXPLOSION: new THREE.Color(0xffaa00),
  DODGE: new THREE.Color(0x6fffd0),
  DUST: new THREE.Color(0x5a7190),
  SPARK: new THREE.Color(0xffd27a)
});

class ParticleSystem {
  constructor() {
    this.root = new THREE.Group();

    // 1. Thruster Plume Particles
    this.thrustCount = CONFIG.POOLS.PARTICLES_THRUST;
    this.thrustGeo = new THREE.BufferGeometry();
    this.thrustPos = new Float32Array(this.thrustCount * 3);
    this.thrustVel = new Float32Array(this.thrustCount * 3);
    this.thrustLife = new Float32Array(this.thrustCount);
    this.thrustColor = new Float32Array(this.thrustCount * 3);

    // 2. Warp Speed Lines Particles
    this.warpCount = CONFIG.POOLS.PARTICLES_WARP;
    this.warpGeo = new THREE.BufferGeometry();
    this.warpPos = new Float32Array(this.warpCount * 3);
    this.warpVelZ = new Float32Array(this.warpCount);

    // 3. Explosion Debris System
    this.expCount = CONFIG.POOLS.PARTICLES_EXPLOSION;
    this.expGeo = new THREE.BufferGeometry();
    this.expPos = new Float32Array(this.expCount * 3);
    this.expVel = new Float32Array(this.expCount * 3);
    this.expLife = new Float32Array(this.expCount);
    this.expMaxLife = new Float32Array(this.expCount);
    this.expGravity = new Float32Array(this.expCount);
    this.expBase = new Float32Array(this.expCount * 3); // colour at birth
    this.expColor = new Float32Array(this.expCount * 3); // colour now, fading to black

    this.thrustPoints = null;
    this.warpPoints = null;
    this.expPoints = null;

    this.qualityScale = 1.0;
    this._expCursor = 0;

    this._initBuffers();
  }

  _initBuffers() {
    // Pooled particles start parked: unspawned points at the origin would sit inside the
    // car and stack (additively) into a glowing blob in the hangar.
    for (let i = 0; i < this.thrustCount; i++) this.thrustPos[i * 3 + 1] = PARKED_Y;
    for (let i = 0; i < this.expCount; i++) this.expPos[i * 3 + 1] = PARKED_Y;

    const map = createDotTexture();

    // 1. Thrusters
    this.thrustGeo.setAttribute('position', new THREE.BufferAttribute(this.thrustPos, 3));
    this.thrustGeo.setAttribute('color', new THREE.BufferAttribute(this.thrustColor, 3));
    const thrustMat = createDotMaterial({ size: 0.3, map, vertexColors: true, opacity: 0.85 });
    this.thrustPoints = new THREE.Points(this.thrustGeo, thrustMat);
    this.thrustPoints.frustumCulled = false; // live particles move anywhere; the bounds would be stale
    this.root.add(this.thrustPoints);

    // 2. Warp Lines
    for (let i = 0; i < this.warpCount; i++) {
      const idx = i * 3;
      this.warpPos[idx] = (Math.random() - 0.5) * 45;
      this.warpPos[idx + 1] = Math.random() * 15;
      this.warpPos[idx + 2] = -Math.random() * 200;
      this.warpVelZ[i] = 120 + Math.random() * 80;
    }
    this.warpGeo.setAttribute('position', new THREE.BufferAttribute(this.warpPos, 3));
    const warpMat = new THREE.PointsMaterial({
      color: 0x00ffff,
      map,
      size: 0.8,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.warpPoints = new THREE.Points(this.warpGeo, warpMat);
    this.root.add(this.warpPoints);

    // 3. Bursts
    for (let i = 0; i < this.expCount; i++) {
      this.expLife[i] = 0;
    }
    this.expGeo.setAttribute('position', new THREE.BufferAttribute(this.expPos, 3));
    this.expGeo.setAttribute('color', new THREE.BufferAttribute(this.expColor, 3));
    const expMat = createDotMaterial({ size: 0.5, map, vertexColors: true, opacity: 0.95 });
    this.expPoints = new THREE.Points(this.expGeo, expMat);
    this.expPoints.frustumCulled = false; // live particles move anywhere; the bounds would be stale
    this.expPoints.visible = false; // drawn only while something is alive
    this.root.add(this.expPoints);
  }

  setQuality(scale) {
    this.qualityScale = scale;
    if (this.warpPoints) {
      this.warpPoints.visible = scale > 0.4;
    }
  }

  emitThruster(playerX, playerY, playerZ, engineColor, isBoosting) {
    const emitCount = isBoosting ? 4 : 2;
    let spawned = 0;

    for (let i = 0; i < this.thrustCount && spawned < emitCount; i++) {
      if (this.thrustLife[i] <= 0) {
        const idx = i * 3;
        this.thrustPos[idx] = playerX + (Math.random() - 0.5) * 0.4;
        this.thrustPos[idx + 1] = playerY + (Math.random() - 0.5) * 0.2;
        this.thrustPos[idx + 2] = playerZ + 2.0;

        this.thrustVel[idx] = (Math.random() - 0.5) * 1.5;
        this.thrustVel[idx + 1] = (Math.random() - 0.5) * 1.0;
        this.thrustVel[idx + 2] = 20 + Math.random() * 30; // Shoot backward

        this.thrustLife[i] = 0.35; // 0.35s lifespan

        this.thrustColor[idx] = engineColor.r;
        this.thrustColor[idx + 1] = engineColor.g;
        this.thrustColor[idx + 2] = engineColor.b;

        spawned++;
      }
    }
  }

  spawnExplosion(x, y, z, count = 40) {
    const actualCount = Math.min(count, Math.floor(this.expCount * this.qualityScale));
    for (let n = 0; n < actualCount; n++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI;
      const speed = 12 + Math.random() * 28;
      if (!this.emit(x, y, z, Math.sin(phi) * Math.cos(theta) * speed, Math.cos(phi) * speed * 0.7,
        Math.sin(phi) * Math.sin(theta) * speed, BurstColor.EXPLOSION, 0.6 + Math.random() * 0.4, 9.8)) return;
    }
  }

  /**
   * Small directed burst. The count follows the quality tier.
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {number} vx  common velocity (m/s)
   * @param {number} vy
   * @param {number} vz
   * @param {number} spread  random speed added on each axis (m/s)
   * @param {THREE.Color} color
   * @param {number} life  seconds
   * @param {number} gravity  m/s^2
   * @param {number} count  at full quality
   */
  burst(x, y, z, vx, vy, vz, spread, color, life, gravity, count) {
    const n = Math.ceil(count * this.qualityScale);
    for (let i = 0; i < n; i++) {
      if (!this.emit(x, y, z, vx + (Math.random() - 0.5) * 2 * spread, vy + (Math.random() - 0.5) * spread,
        vz + (Math.random() - 0.5) * 2 * spread, color, life * (0.7 + Math.random() * 0.6), gravity)) return;
    }
  }

  /** One particle of the burst pool. @returns {boolean} false when every particle is in use */
  emit(x, y, z, vx, vy, vz, color, life, gravity) {
    for (let n = 0; n < this.expCount; n++) {
      const i = this._expCursor;
      this._expCursor = (i + 1) % this.expCount;
      if (this.expLife[i] > 0) continue;
      const idx = i * 3;
      this.expPos[idx] = x;
      this.expPos[idx + 1] = y;
      this.expPos[idx + 2] = z;
      this.expVel[idx] = vx;
      this.expVel[idx + 1] = vy;
      this.expVel[idx + 2] = vz;
      this.expBase[idx] = this.expColor[idx] = color.r;
      this.expBase[idx + 1] = this.expColor[idx + 1] = color.g;
      this.expBase[idx + 2] = this.expColor[idx + 2] = color.b;
      this.expLife[i] = this.expMaxLife[i] = life;
      this.expGravity[i] = gravity;
      return true;
    }
    return false;
  }

  update(dt, playerZ, isBoosting) {
    // 1. Update Thrusters
    let hasActiveThrust = false;
    for (let i = 0; i < this.thrustCount; i++) {
      if (this.thrustLife[i] > 0) {
        hasActiveThrust = true;
        this.thrustLife[i] -= dt;
        const idx = i * 3;
        if (this.thrustLife[i] <= 0) {
          this.thrustPos[idx + 1] = PARKED_Y; // dead: hide until respawned
          continue;
        }
        this.thrustPos[idx] += this.thrustVel[idx] * dt;
        this.thrustPos[idx + 1] += this.thrustVel[idx + 1] * dt;
        this.thrustPos[idx + 2] += this.thrustVel[idx + 2] * dt;
      }
    }
    if (hasActiveThrust) {
      this.thrustGeo.attributes.position.needsUpdate = true;
      this.thrustGeo.attributes.color.needsUpdate = true;
    }

    // 2. Update Warp Lines
    if (this.warpPoints.visible) {
      const warpSpeedMult = isBoosting ? 2.5 : 1.0;
      for (let i = 0; i < this.warpCount; i++) {
        const idx = i * 3;
        this.warpPos[idx + 2] += this.warpVelZ[i] * dt * warpSpeedMult;
        // Wrap around relative to player
        if (this.warpPos[idx + 2] > playerZ + 10) {
          this.warpPos[idx + 2] = playerZ - 220 - Math.random() * 40;
        }
      }
      this.warpGeo.attributes.position.needsUpdate = true;
    }

    // 3. Update Bursts
    let hasActiveExp = false;
    for (let i = 0; i < this.expCount; i++) {
      if (this.expLife[i] > 0) {
        hasActiveExp = true;
        this.expLife[i] -= dt;
        const idx = i * 3;
        if (this.expLife[i] <= 0) {
          this.expPos[idx + 1] = PARKED_Y;
          continue;
        }
        this.expPos[idx] += this.expVel[idx] * dt;
        this.expPos[idx + 1] += this.expVel[idx + 1] * dt;
        this.expPos[idx + 2] += this.expVel[idx + 2] * dt;
        this.expVel[idx + 1] -= this.expGravity[i] * dt;
        const fade = this.expLife[i] / this.expMaxLife[i];
        this.expColor[idx] = this.expBase[idx] * fade;
        this.expColor[idx + 1] = this.expBase[idx + 1] * fade;
        this.expColor[idx + 2] = this.expBase[idx + 2] * fade;
      }
    }
    if (hasActiveExp) {
      this.expGeo.attributes.position.needsUpdate = true;
      this.expGeo.attributes.color.needsUpdate = true;
    }
    this.expPoints.visible = hasActiveExp;
  }
}

export const particleSystem = new ParticleSystem();
