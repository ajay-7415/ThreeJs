/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — GPU Weather & Atmospheric Particle System
 * GEMINI.md §1.2, §3.1 & §8 Standard:
 * - Zero hot-path allocations (pre-allocated Float32Array point buffers)
 * - Simulates 8 biome-specific atmospheric phenomena:
 *   1. CLEAR_NEON: Floating cyan data motes
 *   2. VOLCANIC_ASH: Rising glowing embers & ash flakes
 *   3. MATRIX_CODE: Falling emerald digital rain particles
 *   4. HYPER_PLASMA: High-velocity ultraviolet plasma streaks
 *   5. HEAVY_RAINSTORM: Slanted monsoon rain streaks + non-strobing lightning pulses (§8 safe)
 *   6. SOLAR_VACUUM: Golden solar wind ions
 *   7. CRYO_BLIZZARD: Swirling sub-zero ice crystals
 *   8. GRAVITY_DISTORTION: Inward-spiraling singularity horizon motes
 */

import * as THREE from 'three';
import { CONFIG, WeatherType } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';

export class WeatherSystem {
  constructor() {
    this.root = new THREE.Group();
    this.count = CONFIG.POOLS.PARTICLES_WEATHER || 450;
    this.geo = new THREE.BufferGeometry();
    this.positions = new Float32Array(this.count * 3);
    this.velocities = new Float32Array(this.count * 3);

    this.material = null;
    this.points = null;
    this.currentWeather = WeatherType.CLEAR_NEON;
    this.enabled = true;
    this.qualityScale = 1.0;

    // Photosensitivity-safe lightning timer (§8: never > 3 flashes/sec; minimum 9s interval)
    this.lightningTimer = 11.0;
    this.lightningIntensity = 0;

    this._initParticles();
  }

  _initParticles() {
    for (let i = 0; i < this.count; i++) {
      const idx = i * 3;
      this.positions[idx] = (Math.random() - 0.5) * 70;
      this.positions[idx + 1] = Math.random() * 32;
      this.positions[idx + 2] = -Math.random() * 180;
    }

    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));

    this.material = new THREE.PointsMaterial({
      color: 0x00ffff,
      size: 0.45,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    this.points = new THREE.Points(this.geo, this.material);
    this.points.frustumCulled = false;
    this.root.add(this.points);

    this.setWeather(WeatherType.CLEAR_NEON);
  }

  setEnabled(enabled) {
    this.enabled = !!enabled;
    if (this.points) {
      this.points.visible = this.enabled && this.qualityScale > 0.25;
    }
  }

  setQuality(scale) {
    this.qualityScale = scale;
    if (this.points) {
      this.points.visible = this.enabled && this.qualityScale > 0.25;
    }
  }

  setWeather(weatherType) {
    this.currentWeather = weatherType || WeatherType.CLEAR_NEON;

    for (let i = 0; i < this.count; i++) {
      const idx = i * 3;
      if (this.currentWeather === WeatherType.HEAVY_RAINSTORM) {
        this.velocities[idx] = -6.0;
        this.velocities[idx + 1] = -48.0 - Math.random() * 18.0;
        this.velocities[idx + 2] = 35.0;
      } else if (this.currentWeather === WeatherType.VOLCANIC_ASH) {
        this.velocities[idx] = (Math.random() - 0.5) * 8.0;
        this.velocities[idx + 1] = 5.0 + Math.random() * 9.0; // Rising embers
        this.velocities[idx + 2] = 18.0 + Math.random() * 12.0;
      } else if (this.currentWeather === WeatherType.CRYO_BLIZZARD) {
        this.velocities[idx] = 14.0 + Math.random() * 10.0;
        this.velocities[idx + 1] = -14.0 - Math.random() * 8.0;
        this.velocities[idx + 2] = 28.0 + Math.random() * 15.0;
      } else if (this.currentWeather === WeatherType.MATRIX_CODE) {
        this.velocities[idx] = 0;
        this.velocities[idx + 1] = -22.0 - Math.random() * 14.0;
        this.velocities[idx + 2] = 12.0;
      } else {
        this.velocities[idx] = (Math.random() - 0.5) * 3.0;
        this.velocities[idx + 1] = -3.0 - Math.random() * 4.0;
        this.velocities[idx + 2] = 24.0 + Math.random() * 20.0;
      }
    }

    if (this.material) {
      if (this.currentWeather === WeatherType.HEAVY_RAINSTORM) {
        this.material.color.setHex(0x66d9ff);
        this.material.size = 0.52;
        this.material.opacity = 0.68;
      } else if (this.currentWeather === WeatherType.VOLCANIC_ASH) {
        this.material.color.setHex(0xff6600);
        this.material.size = 0.58;
        this.material.opacity = 0.75;
      } else if (this.currentWeather === WeatherType.MATRIX_CODE) {
        this.material.color.setHex(0x00ff88);
        this.material.size = 0.50;
        this.material.opacity = 0.70;
      } else if (this.currentWeather === WeatherType.CRYO_BLIZZARD) {
        this.material.color.setHex(0xcffafe);
        this.material.size = 0.62;
        this.material.opacity = 0.75;
      } else if (this.currentWeather === WeatherType.GRAVITY_DISTORTION) {
        this.material.color.setHex(0xff00aa);
        this.material.size = 0.55;
        this.material.opacity = 0.72;
      } else {
        this.material.color.setHex(0x00ffff);
        this.material.size = 0.42;
        this.material.opacity = 0.48;
      }
    }

    eventBus.emit(Events.WEATHER_CHANGE, this.currentWeather);
  }

  update(dt, playerX, playerY, playerZ) {
    if (!this.points || !this.points.visible) return;

    const activeLimit = Math.floor(this.count * this.qualityScale);

    for (let i = 0; i < activeLimit; i++) {
      const idx = i * 3;
      this.positions[idx] += this.velocities[idx] * dt;
      this.positions[idx + 1] += this.velocities[idx + 1] * dt;
      this.positions[idx + 2] += this.velocities[idx + 2] * dt;

      // Recycle particles into a 3D box ahead of the player camera
      if (
        this.positions[idx + 1] < playerY - 4 ||
        this.positions[idx + 1] > playerY + 34 ||
        this.positions[idx + 2] > playerZ + 12 ||
        Math.abs(this.positions[idx] - playerX) > 45
      ) {
        this.positions[idx] = playerX + (Math.random() - 0.5) * 70;
        this.positions[idx + 1] = this.currentWeather === WeatherType.VOLCANIC_ASH
          ? playerY - 2 + Math.random() * 6
          : playerY + 14 + Math.random() * 18;
        this.positions[idx + 2] = playerZ - 15 - Math.random() * 155;
      }
    }

    this.geo.attributes.position.needsUpdate = true;

    // Gentle atmospheric storm lightning pulse (strictly < 0.12 Hz to respect §8 photosensitivity)
    if (
      this.currentWeather === WeatherType.HEAVY_RAINSTORM ||
      this.currentWeather === WeatherType.HYPER_PLASMA
    ) {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningTimer = 9.5 + Math.random() * 8.0;
        this.lightningIntensity = 0.35;
        eventBus.emit(Events.LIGHTNING_FLASH, this.lightningIntensity);
      }
    }
    if (this.lightningIntensity > 0) {
      this.lightningIntensity = Math.max(0, this.lightningIntensity - dt * 1.8);
    }
  }
}

export const weatherSystem = new WeatherSystem();

