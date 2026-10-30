/**
 * CYBERDRIVE 2099 - High-Performance Dynamic Chase Camera System
 * GEMINI.md §1.2 & §3.3 Standard
 * - Zero hot-path vector allocation (pre-allocated module scratches)
 * - Frame-rate independent exponential damping: 1 - Math.exp(-lambda * dt)
 * - Dynamic FOV kick on boost (66° -> 84°)
 * - Lateral banking / roll physics
 * - Multi-axis trauma-based screen shake (trauma^2) with accessibility slider
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { saveSystem } from '../core/save.js';
import { trackManager } from '../entities/track.js';

// Pre-allocated scratch objects (§1.2)
const _vTargetPos = new THREE.Vector3();
const _vDesiredCamPos = new THREE.Vector3();
const _vLookAt = new THREE.Vector3();
const _playerTrackTransform = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0 };
const _aheadTrackTransform = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0 };

class CameraSystem {
  constructor() {
    this.camera = null;
    this.trauma = 0; // Decays over time; shake = trauma * trauma
    this.shakeIntensitySetting = 0.8;
    this.reducedMotion = false;
    this.isHangarMode = true;
    this.hangarOrbitAngle = 0;
  }

  init(aspect) {
    this.camera = new THREE.PerspectiveCamera(
      CONFIG.CAMERA.BASE_FOV,
      aspect,
      0.1,
      1200
    );
    this.camera.position.set(0, 4, 10);
    this.camera.lookAt(0, 0, -10);

    // Load initial accessibility settings (§8)
    this.shakeIntensitySetting = (saveSystem.getSetting('shakeIntensity') ?? 80) / 100;
    this.baseFov = Number(saveSystem.getSetting('baseFov') || CONFIG.CAMERA.BASE_FOV);
    const osReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reducedMotion = !!(saveSystem.getSetting('reducedMotion') ?? osReducedMotion);

    // Subscribe to shake triggers (§3.3)
    eventBus.on(Events.SHAKE_CAMERA, (amount = 0.5) => {
      this.addTrauma(amount);
    });

    eventBus.on('SETTINGS_CHANGED', () => {
      this.shakeIntensitySetting = (saveSystem.getSetting('shakeIntensity') ?? 80) / 100;
      this.baseFov = Number(saveSystem.getSetting('baseFov') || CONFIG.CAMERA.BASE_FOV);
      this.reducedMotion = !!saveSystem.getSetting('reducedMotion');
    });
  }

  addTrauma(amount) {
    if (this.reducedMotion) return;
    this.trauma = Math.min(1.0, this.trauma + amount * this.shakeIntensitySetting);
  }

  setAspect(width, height) {
    if (this.camera) {
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    }
  }

  update(dt, playerPosition, playerLateralVelocity, isBoosting, isBraking) {
    if (!this.camera) return;

    if (this.isHangarMode) {
      // Smooth showroom turntable orbit framing the 3D Hypercar in the open right viewport area
      this.hangarOrbitAngle += dt * 0.42;
      const radius = 5.6;
      this.camera.position.x = Math.sin(this.hangarOrbitAngle) * radius - 1.15;
      this.camera.position.z = Math.cos(this.hangarOrbitAngle) * radius + 1.1;
      this.camera.position.y = 1.6 + Math.sin(this.hangarOrbitAngle * 0.8) * 0.22;
      this.camera.lookAt(-1.15, 0.32, 0);
      return;
    }

    // 1. Calculate Target Chase Position
    _vTargetPos.copy(playerPosition);
    const trackInfo = trackManager.getTrackTransform(playerPosition.z, _playerTrackTransform);

    _vDesiredCamPos.set(
      _vTargetPos.x * 0.95 + trackInfo.x * 0.05,
      _vTargetPos.y + CONFIG.CAMERA.CHASE_OFFSET_Y + (isBoosting ? 0.35 : 0),
      _vTargetPos.z + CONFIG.CAMERA.CHASE_OFFSET_Z
    );

    // 2. Frame-rate independent exponential damping (§12)
    const factor = 1 - Math.exp(-CONFIG.CAMERA.DAMPING_LAMBDA * dt);
    this.camera.position.lerp(_vDesiredCamPos, factor);

    // 3. Dynamic FOV Kick on Boost / Air Brake (§3.3 & §8 FOV Slider)
    const baseFov = this.baseFov || CONFIG.CAMERA.BASE_FOV;
    let targetFov = baseFov;
    if (isBoosting) {
      targetFov = baseFov + 18;
    } else if (isBraking) {
      targetFov = baseFov - 4;
    }
    if (this.reducedMotion) targetFov = baseFov;
    this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-8.0 * dt));
    this.camera.updateProjectionMatrix();

    // 4. Look-Ahead Point following 3D track curve ahead
    const aheadTrackInfo = trackManager.getTrackTransform(playerPosition.z + CONFIG.CAMERA.LOOK_AHEAD_Z, _aheadTrackTransform);
    _vLookAt.set(
      aheadTrackInfo.x * 0.7 + _vTargetPos.x * 0.3,
      aheadTrackInfo.y + 0.8,
      _vTargetPos.z + CONFIG.CAMERA.LOOK_AHEAD_Z
    );
    this.camera.lookAt(_vLookAt);

    // 5. Dynamic Banking / Roll on Steering & Highway banking curves (§3.3)
    if (!this.reducedMotion) {
      const targetRoll = -playerLateralVelocity * 0.012 + trackInfo.roll * 0.55;
      this.camera.rotation.z += (targetRoll - this.camera.rotation.z) * factor;
    }

    // 6. Multi-Axis Trauma Screen Shake (§3.3)
    if (this.trauma > 0.001) {
      const shake = this.trauma * this.trauma;
      const shakeFreq = performance.now() * 0.035;
      const offsetX = Math.sin(shakeFreq) * shake * 0.45;
      const offsetY = Math.cos(shakeFreq * 1.3) * shake * 0.45;
      const offsetRoll = Math.sin(shakeFreq * 0.7) * shake * 0.04;

      this.camera.position.x += offsetX;
      this.camera.position.y += offsetY;
      this.camera.rotation.z += offsetRoll;

      // Exponential decay: ~1 second half-life
      this.trauma = Math.max(0, this.trauma - dt * 1.55);
    }
  }

  setHangarMode(active) {
    this.isHangarMode = active;
    if (!active && this.camera) {
      this.camera.fov = CONFIG.CAMERA.BASE_FOV;
      this.camera.updateProjectionMatrix();
    }
  }
}

export const cameraSystem = new CameraSystem();
