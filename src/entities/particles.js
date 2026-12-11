/**
 * CYBERDRIVE 2099 - GPU High-Performance Particle Engine
 * GEMINI.md §1.2 & §3.3 Standard
 * - Zero hot-path allocations (pre-allocated Float32Array point buffers)
 * - Plasma thruster exhaust sparks
 * - Supersonic warp velocity streaks
 * - Heavy kinetic explosion debris bursts
 * - Dynamic particle caps based on adaptive quality tier
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';

/** Y coordinate for dead / unspawned pooled particles: far below anything visible. */
export const PARKED_Y = -1e5;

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

    this.thrustPoints = null;
    this.warpPoints = null;
    this.expPoints = null;

    this.qualityScale = 1.0;

    this._initBuffers();
  }

  _initBuffers() {
    // Pooled particles start parked: unspawned points at the origin would sit inside the
    // car and stack (additively) into a glowing blob in the hangar.
    for (let i = 0; i < this.thrustCount; i++) this.thrustPos[i * 3 + 1] = PARKED_Y;
    for (let i = 0; i < this.expCount; i++) this.expPos[i * 3 + 1] = PARKED_Y;

    // 1. Thrusters
    this.thrustGeo.setAttribute('position', new THREE.BufferAttribute(this.thrustPos, 3));
    this.thrustGeo.setAttribute('color', new THREE.BufferAttribute(this.thrustColor, 3));
    const thrustMat = new THREE.PointsMaterial({
      size: 0.45,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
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
      size: 0.6,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.warpPoints = new THREE.Points(this.warpGeo, warpMat);
    this.root.add(this.warpPoints);

    // 3. Explosions
    for (let i = 0; i < this.expCount; i++) {
      this.expLife[i] = 0;
    }
    this.expGeo.setAttribute('position', new THREE.BufferAttribute(this.expPos, 3));
    const expMat = new THREE.PointsMaterial({
      color: 0xffaa00,
      size: 0.85,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.expPoints = new THREE.Points(this.expGeo, expMat);
    this.expPoints.frustumCulled = false; // live particles move anywhere; the bounds would be stale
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
    let spawned = 0;

    for (let i = 0; i < this.expCount && spawned < actualCount; i++) {
      if (this.expLife[i] <= 0) {
        const idx = i * 3;
        this.expPos[idx] = x;
        this.expPos[idx + 1] = y;
        this.expPos[idx + 2] = z;

        const theta = Math.random() * Math.PI * 2;
        const phi = Math.random() * Math.PI;
        const speed = 12 + Math.random() * 28;

        this.expVel[idx] = Math.sin(phi) * Math.cos(theta) * speed;
        this.expVel[idx + 1] = Math.cos(phi) * speed * 0.7;
        this.expVel[idx + 2] = Math.sin(phi) * Math.sin(theta) * speed;

        this.expLife[i] = 0.6 + Math.random() * 0.4;
        spawned++;
      }
    }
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

    // 3. Update Explosions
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
        this.expVel[idx + 1] -= 9.8 * dt; // Gravity on debris
      }
    }
    if (hasActiveExp) {
      this.expGeo.attributes.position.needsUpdate = true;
    }
  }
}

export const particleSystem = new ParticleSystem();
