/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — GPU Weather & Atmospheric Particle System
 * The particles live in a box that surrounds the camera and wraps around. The vertex shader
 * finds their places from a clock, so nothing is computed or uploaded per particle and frame.
 * Rain, digital rain, plasma and snow storms are thin streaks; embers, dust and ice are soft dots.
 */

import * as THREE from 'three';
import { CONFIG, WeatherType } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';

/**
 * `share` of the pool in use, `velocity` in m/s, `size` of a dot in m or length of a streak in s.
 * @type {Record<string, { streak: boolean, color: number, share: number, size: number, opacity: number, velocity: [number, number, number] }>}
 */
const REGIMES = {
  [WeatherType.CLEAR_NEON]: { streak: false, color: 0xffc4e8, share: 0.22, size: 0.07, opacity: 0.45, velocity: [0.6, -0.5, 1] },
  [WeatherType.VOLCANIC_ASH]: { streak: false, color: 0xff7a24, share: 0.5, size: 0.10, opacity: 0.95, velocity: [2.5, 5, 6] },
  [WeatherType.MATRIX_CODE]: { streak: true, color: 0x4dffb0, share: 0.45, size: 0.045, opacity: 0.45, velocity: [0, -24, 0] },
  [WeatherType.HYPER_PLASMA]: { streak: true, color: 0xe28cff, share: 0.3, size: 0.05, opacity: 0.4, velocity: [2, -3, 40] },
  [WeatherType.HEAVY_RAINSTORM]: { streak: true, color: 0xb4dcff, share: 1, size: 0.03, opacity: 0.34, velocity: [-6, -52, 22] },
  [WeatherType.SOLAR_VACUUM]: { streak: false, color: 0xffd890, share: 0.2, size: 0.06, opacity: 0.5, velocity: [0.5, 0.2, 4] },
  [WeatherType.CRYO_BLIZZARD]: { streak: false, color: 0xe8faff, share: 1, size: 0.09, opacity: 0.8, velocity: [13, -11, 24] },
  [WeatherType.GRAVITY_DISTORTION]: { streak: true, color: 0xff5aa8, share: 0.35, size: 0.08, opacity: 0.45, velocity: [0, 16, 8] }
};

const PARTICLE_PLACE = /* glsl */`
  uniform vec3 uTravel;
  attribute vec3 aSeed;
  const vec3 BOX = vec3(64.0, 34.0, 90.0);
  vec3 particlePlace() {
    vec3 ahead = -vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z);
    vec3 middle = cameraPosition + ahead * 34.0;
    vec3 p = aSeed * BOX + uTravel * (0.75 + 0.5 * fract(aSeed.x * 37.0));
    return middle + mod(p - middle, BOX) - BOX * 0.5;
  }
  /** Nothing right in front of the lens, nothing far away. */
  float particleFade(float depth) {
    return smoothstep(3.0, 11.0, depth) * smoothstep(75.0, 35.0, depth);
  }
`;

export class WeatherSystem {
  constructor() {
    this.root = new THREE.Group();
    this.count = CONFIG.POOLS.PARTICLES_WEATHER || 450;
    this.currentWeather = WeatherType.CLEAR_NEON;
    this.regime = REGIMES[WeatherType.CLEAR_NEON];
    this.enabled = true;
    this.qualityScale = 1.0;

    // Photosensitivity-safe lightning timer (§8: never > 3 flashes/sec; minimum 9s interval)
    this.lightningTimer = 11.0;
    this.lightningIntensity = 0;

    this._initParticles();
  }

  _initParticles() {
    const seeds = new Float32Array(this.count * 6); // both ends of a streak share a seed
    const ends = new Float32Array(this.count * 2);
    const dots = new Float32Array(this.count * 3);
    for (let i = 0; i < this.count; i++) {
      for (let k = 0; k < 3; k++) dots[i * 3 + k] = seeds[i * 6 + k] = seeds[i * 6 + 3 + k] = Math.random();
      ends[i * 2 + 1] = 1;
    }
    this.uniforms = {
      uTravel: { value: new THREE.Vector3() },
      uVelocity: { value: new THREE.Vector3() },
      uColor: { value: new THREE.Color() },
      uSize: { value: 0.1 },
      uOpacity: { value: 0.5 }
    };
    const common = { uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

    const dotGeometry = new THREE.BufferGeometry();
    dotGeometry.setAttribute('position', new THREE.BufferAttribute(dots, 3));
    dotGeometry.setAttribute('aSeed', new THREE.BufferAttribute(dots, 3));
    this.points = new THREE.Points(dotGeometry, new THREE.ShaderMaterial({
      ...common,
      vertexShader: /* glsl */`
        ${PARTICLE_PLACE}
        uniform float uSize;
        varying float vFade;
        void main() {
          vec4 view = viewMatrix * vec4(particlePlace(), 1.0);
          gl_Position = projectionMatrix * view;
          float px = uSize * projectionMatrix[1][1] * 720.0 / -view.z * (0.6 + 0.8 * aSeed.y);
          gl_PointSize = clamp(px, 1.5, 12.0);
          vFade = particleFade(-view.z) * min(1.0, px / 1.5);
        }
      `,
      fragmentShader: /* glsl */`
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vFade;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(uColor, smoothstep(0.5, 0.08, r) * uOpacity * vFade);
        }
      `
    }));

    const streakGeometry = new THREE.BufferGeometry();
    streakGeometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    streakGeometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
    streakGeometry.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
    this.streaks = new THREE.LineSegments(streakGeometry, new THREE.ShaderMaterial({
      ...common,
      vertexShader: /* glsl */`
        ${PARTICLE_PLACE}
        uniform vec3 uVelocity;
        uniform float uSize;
        attribute float aEnd;
        varying float vFade;
        void main() {
          vec3 p = particlePlace();
          vFade = particleFade(-(viewMatrix * vec4(p, 1.0)).z) * (1.0 - aEnd);
          gl_Position = projectionMatrix * viewMatrix * vec4(p - uVelocity * uSize * aEnd, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vFade;
        void main() {
          gl_FragColor = vec4(uColor, uOpacity * vFade);
        }
      `
    }));
    this.points.frustumCulled = this.streaks.frustumCulled = false;
    this.root.add(this.points, this.streaks);
    this.setWeather(WeatherType.CLEAR_NEON);
  }

  /** Show the kind of particle the weather needs, as many as the quality allows. */
  _applyDensity() {
    const shown = this.enabled && this.qualityScale > 0.25;
    const n = Math.floor(this.count * this.regime.share * this.qualityScale);
    this.points.visible = shown && !this.regime.streak;
    this.streaks.visible = shown && this.regime.streak;
    this.points.geometry.setDrawRange(0, n);
    this.streaks.geometry.setDrawRange(0, n * 2);
  }

  setEnabled(enabled) {
    this.enabled = !!enabled;
    this._applyDensity();
  }

  setQuality(scale) {
    this.qualityScale = scale;
    this._applyDensity();
  }

  setWeather(weatherType) {
    this.currentWeather = weatherType || WeatherType.CLEAR_NEON;
    this.regime = REGIMES[this.currentWeather] || REGIMES[WeatherType.CLEAR_NEON];
    const u = this.uniforms;
    u.uTravel.value.set(0, 0, 0);
    u.uVelocity.value.fromArray(this.regime.velocity);
    u.uColor.value.setHex(this.regime.color);
    u.uSize.value = this.regime.size;
    u.uOpacity.value = this.regime.opacity;
    this._applyDensity();
    eventBus.emit(Events.WEATHER_CHANGE, this.currentWeather);
  }

  update(dt) {
    if (!this.points.visible && !this.streaks.visible) return;
    this.uniforms.uTravel.value.addScaledVector(this.uniforms.uVelocity.value, dt);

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

