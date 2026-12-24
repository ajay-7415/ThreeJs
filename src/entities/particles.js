/**
 * CYBERDRIVE 2099 - GPU High-Performance Particle Engine
 * GEMINI.md §1.2 & §3.3 Standard
 * - Zero hot-path allocations (pre-allocated Float32Array point buffers)
 * - Plasma thruster exhaust sparks
 * - Speed streaks beside the road, moved by the vertex shader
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

/** Road length covered by the streaks, and how much of it is behind the camera (m). */
const STREAK_RANGE = 150;
const STREAK_BEHIND = 12;
/** Speed at which they start to show (m/s), a little under cruising speed. */
const STREAK_FROM = 40;

/** Lines rushing past beside and above the road, never over it. They live in the car's own space. */
function createStreaks(count) {
  const position = new Float32Array(count * 6);
  const end = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const angle = (Math.random() * 1.1 - 0.05) * Math.PI; // an arch around the road
    const radius = 17 + Math.random() * 12;
    const x = Math.cos(angle) * radius;
    const y = Math.max(0.6, Math.sin(angle) * radius * 0.62);
    const z = Math.random() * STREAK_RANGE;
    position.set([x, y, z, x, y, z], i * 6);
    end[i * 2 + 1] = 1;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('end', new THREE.BufferAttribute(end, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0x9fe8ff) }, uTravel: { value: 0 }, uLength: { value: 1 }, uOpacity: { value: 0 } },
    vertexShader: `
      attribute float end;
      uniform float uTravel;
      uniform float uLength;
      varying float vAlpha;
      void main() {
        float z = mod(position.z + uTravel, ${STREAK_RANGE.toFixed(1)});
        vAlpha = (1.0 - end) * smoothstep(0.0, 50.0, z) * smoothstep(${STREAK_RANGE.toFixed(1)}, ${(STREAK_RANGE - 10).toFixed(1)}, z);
        z += ${(STREAK_BEHIND - STREAK_RANGE).toFixed(1)} - end * uLength;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy, z, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vAlpha;
      void main() {
        gl_FragColor = vec4(uColor, vAlpha * uOpacity);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false; // always around the camera
  lines.visible = false;
  return lines;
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

    // 2. Speed streaks beside and above the road
    this.streaks = createStreaks(CONFIG.POOLS.PARTICLES_WARP >> 1);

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

    this.root.add(this.streaks);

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
  }

  /**
   * Speed streaks around the car; call once per frame.
   * @param {number} dt
   * @param {THREE.Vector3} position
   * @param {THREE.Quaternion} heading
   * @param {number} speed  m/s
   * @param {boolean} steady  the player asked for calm motion
   */
  driveStreaks(dt, position, heading, speed, steady) {
    const pace = Math.max(0, Math.min(1, (speed - STREAK_FROM) / (CONFIG.PHYSICS.BOOST_SPEED - STREAK_FROM)));
    this.streaks.visible = this.qualityScale > 0 && pace > 0;
    if (!this.streaks.visible) return;
    this.streaks.position.copy(position);
    this.streaks.quaternion.copy(heading);
    const { uTravel, uLength, uOpacity } = this.streaks.material.uniforms;
    uTravel.value = (uTravel.value + speed * dt) % STREAK_RANGE;
    uLength.value = (steady ? 3 : 4) + pace * (steady ? 2 : 9);
    uOpacity.value = pace * (steady ? 0.3 : 0.6);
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

    // 2. Update Bursts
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
