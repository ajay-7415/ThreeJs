/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — 5-Mode Dynamic Camera Rig & Photo Mode Director
 * GEMINI.md §1.2, §3.3 & §8 Standard:
 * - Zero hot-path vector allocations (pre-allocated module scratch objects)
 * - Frame-rate independent exponential damping: `1 - Math.exp(-lambda * dt)`
 * - 5 Selectable Camera Views (`[C]` key / HUD button):
 *   1. CHASE_DYNAMIC: Signature low-slung cyber-chase cam with lookahead & banking
 *   2. CHASE_FAR: Tactical wide-angle view ideal for 12-car Grand Prix pack battles & Bosses
 *   3. COCKPIT_3D: First-person interior cockpit view inside the hypercar canopy
 *   4. HOOD_BUMPER: Ultra-low nose-cam delivering visceral 400+ km/h road-rush sensation
 *   5. PHOTO_ORBIT: Free-orbit cinematic camera for paused Photo Mode screenshots
 * - Rear-View Look-Back Mirror toggle (`[R]` key)
 * - Multi-axis trauma² screen shake with accessibility slider & reduced-motion support
 */

import * as THREE from 'three';
import { CONFIG, CameraModeId } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { saveSystem } from '../core/save.js';
import { trackManager } from '../entities/track.js';
import { createTrackFrame } from '../math/spline3d.js';

/** Hangar orbit distance from the car (m) and sideways aim shift that clears the left panel. */
const HANGAR_ORBIT_RADIUS = 8.4;
const HANGAR_FRAME_SHIFT = 1.9;
/** Chase-camera roll: share of the steering/banking roll applied, and its smoothing rate (1/s). */
const CAMERA_ROLL_GAIN = 0.35;
const CAMERA_ROLL_LAMBDA = 6;

const _vTargetPos = new THREE.Vector3();
const _vDesiredCamPos = new THREE.Vector3();
const _vLookAt = new THREE.Vector3();
const _playerTrackTransform = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0 };
const _aheadTrackTransform = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0 };
// Custom (editor) loops can face any heading: the chase camera follows the track frame.
const _camFrame = createTrackFrame();
const _camAheadFrame = createTrackFrame();

const PLAYABLE_CAMERA_MODES = [
  CameraModeId.CHASE_DYNAMIC,
  CameraModeId.CHASE_FAR,
  CameraModeId.COCKPIT_3D,
  CameraModeId.HOOD_BUMPER
];

const CAMERA_MODE_LABELS = {
  [CameraModeId.CHASE_DYNAMIC]: 'DYNAMIC CHASE CAM',
  [CameraModeId.CHASE_FAR]: 'TACTICAL WIDE CAM',
  [CameraModeId.COCKPIT_3D]: '3D COCKPIT CANOPY',
  [CameraModeId.HOOD_BUMPER]: 'HYPER-NOSE BUMPER CAM',
  [CameraModeId.PHOTO_ORBIT]: 'PHOTO DIRECTOR ORBIT'
};

export class CameraSystem {
  constructor() {
    /** Smoothed view-axis roll used on custom loops (any heading). */
    this.customRoll = 0;
    this.camera = null;
    this.trauma = 0;
    this.shakeIntensitySetting = 0.8;
    this.reducedMotion = false;
    this.isHangarMode = true;
    this.hangarOrbitAngle = 0;

    this.modeIndex = 0;
    this.mode = CameraModeId.CHASE_DYNAMIC;
    this.isRearView = false;
    this.isPhotoMode = false;

    // Photo Mode Orbit Parameters
    this.photoYaw = 0.65;
    this.photoPitch = 0.25;
    this.photoRadius = 7.2;
    this.photoRoll = 0.0;
    this.photoFov = 58;
  }

  init(aspect) {
    this.camera = new THREE.PerspectiveCamera(
      CONFIG.CAMERA.BASE_FOV,
      aspect,
      0.1,
      1250
    );
    this.camera.position.set(0, 4, 10);
    this.camera.lookAt(0, 0, -10);

    this.shakeIntensitySetting = (saveSystem.getSetting('shakeIntensity') ?? 80) / 100;
    this.baseFov = Number(saveSystem.getSetting('baseFov') || CONFIG.CAMERA.BASE_FOV);
    const osReducedMotion = typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reducedMotion = !!(saveSystem.getSetting('reducedMotion') ?? osReducedMotion);

    const savedMode = saveSystem.getSetting('cameraMode');
    if (savedMode && PLAYABLE_CAMERA_MODES.indexOf(savedMode) !== -1) {
      this.modeIndex = PLAYABLE_CAMERA_MODES.indexOf(savedMode);
      this.mode = savedMode;
    }

    eventBus.on(Events.SHAKE_CAMERA, (amount = 0.5) => {
      this.addTrauma(amount);
    });

    eventBus.on(Events.CAMERA_MODE_CYCLE, () => {
      this.cycleMode();
    });

    eventBus.on(Events.REAR_VIEW_TOGGLE, (lookingBack) => {
      this.isRearView = !!lookingBack;
    });

    eventBus.on('SETTINGS_CHANGED', () => {
      this.shakeIntensitySetting = (saveSystem.getSetting('shakeIntensity') ?? 80) / 100;
      this.baseFov = Number(saveSystem.getSetting('baseFov') || CONFIG.CAMERA.BASE_FOV);
      this.reducedMotion = !!saveSystem.getSetting('reducedMotion');
    });
  }

  cycleMode() {
    this.modeIndex = (this.modeIndex + 1) % PLAYABLE_CAMERA_MODES.length;
    this.mode = PLAYABLE_CAMERA_MODES[this.modeIndex];
    saveSystem.setSetting('cameraMode', this.mode);
    const label = CAMERA_MODE_LABELS[this.mode] || this.mode;
    eventBus.emit(Events.CAMERA_MODE_CHANGED, this.mode, label);
    eventBus.emit(Events.FLOATING_TEXT, `CAMERA // ${label}`, '#00ffff');
    return this.mode;
  }

  setMode(modeId) {
    const idx = PLAYABLE_CAMERA_MODES.indexOf(modeId);
    if (idx !== -1) {
      this.modeIndex = idx;
      this.mode = modeId;
      saveSystem.setSetting('cameraMode', this.mode);
      eventBus.emit(Events.CAMERA_MODE_CHANGED, this.mode, CAMERA_MODE_LABELS[this.mode]);
    }
  }

  setPhotoMode(active) {
    this.isPhotoMode = !!active;
    if (this.isPhotoMode && this.camera) {
      this.camera.fov = this.photoFov;
      this.camera.updateProjectionMatrix();
    }
  }

  adjustPhotoCamera(dYaw = 0, dPitch = 0, dRadius = 0, dRoll = 0, fov = null) {
    this.photoYaw += dYaw;
    this.photoPitch = Math.max(-0.15, Math.min(1.25, this.photoPitch + dPitch));
    this.photoRadius = Math.max(2.6, Math.min(22.0, this.photoRadius + dRadius));
    this.photoRoll = Math.max(-0.6, Math.min(0.6, this.photoRoll + dRoll));
    if (fov !== null && this.camera) {
      this.photoFov = Math.max(30, Math.min(95, fov));
      this.camera.fov = this.photoFov;
      this.camera.updateProjectionMatrix();
    }
  }

  addTrauma(amount) {
    if (this.reducedMotion) return;
    this.trauma = Math.min(1.0, this.trauma + amount * this.shakeIntensitySetting);
  }

  setAspect(width, height) {
    if (this.camera && height > 0) {
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} [playerPosition]
   * @param {number} [playerLateralVelocity]
   * @param {boolean} [isBoosting]
   * @param {boolean} [isBraking]
   * @param {number} [trackS] player arc position; used on custom loops where forward is not -z
   */
  update(dt, playerPosition, playerLateralVelocity = 0, isBoosting = false, isBraking = false, trackS = undefined) {
    if (!this.camera) return;

    if (this.isHangarMode) {
      // Orbit the car itself (at the origin) far enough to frame its full ~5 m length, and
      // aim slightly to the camera's left so the car sits right of the garage panel.
      this.hangarOrbitAngle += dt * 0.32;
      const radius = HANGAR_ORBIT_RADIUS;
      const sx = Math.sin(this.hangarOrbitAngle);
      const cz = Math.cos(this.hangarOrbitAngle);
      this.camera.position.set(sx * radius, 2.1 + Math.sin(this.hangarOrbitAngle * 0.8) * 0.25, cz * radius);
      // view direction is (-sx, -cz); its left-hand side is (-cz, +sx)
      this.camera.lookAt(-cz * HANGAR_FRAME_SHIFT, 0.5, sx * HANGAR_FRAME_SHIFT);
      return;
    }

    if (!playerPosition) return;
    _vTargetPos.copy(playerPosition);

    // Photo Mode Orbit Camera
    if (this.isPhotoMode) {
      const cosP = Math.cos(this.photoPitch);
      this.camera.position.set(
        _vTargetPos.x + Math.sin(this.photoYaw) * cosP * this.photoRadius,
        _vTargetPos.y + Math.sin(this.photoPitch) * this.photoRadius + 0.5,
        _vTargetPos.z + Math.cos(this.photoYaw) * cosP * this.photoRadius
      );
      this.camera.lookAt(_vTargetPos.x, _vTargetPos.y + 0.35, _vTargetPos.z);
      this.camera.rotation.z += this.photoRoll;
      return;
    }

    // Shipped circuits run forward along -z and keep the z-keyed camera below unchanged;
    // custom loops orient the same offsets along the track tangent at the player's s.
    const headingAware = trackS !== undefined && trackManager.spline.isCustomTrack;
    const trackInfo = headingAware
      ? this._customTrackInfo(trackS, _playerTrackTransform)
      : trackManager.getTrackTransform(playerPosition.z, _playerTrackTransform);

    // 1. Mode-Specific Offsets & Look-Ahead
    let offsetY = CONFIG.CAMERA.CHASE_OFFSET_Y;
    let offsetZ = CONFIG.CAMERA.CHASE_OFFSET_Z;
    let lookAheadZ = CONFIG.CAMERA.LOOK_AHEAD_Z;
    let dampingLambda = CONFIG.CAMERA.DAMPING_LAMBDA;
    let fovBoostAdd = 18;

    if (this.mode === CameraModeId.CHASE_FAR) {
      offsetY = CONFIG.CAMERA.FAR_OFFSET_Y;
      offsetZ = CONFIG.CAMERA.FAR_OFFSET_Z;
      lookAheadZ = -24;
      dampingLambda = 11.5;
    } else if (this.mode === CameraModeId.COCKPIT_3D) {
      offsetY = CONFIG.CAMERA.COCKPIT_OFFSET_Y;
      offsetZ = CONFIG.CAMERA.COCKPIT_OFFSET_Z;
      lookAheadZ = -32;
      dampingLambda = 36.0; // Tightly coupled to cockpit seat
      fovBoostAdd = 12;
    } else if (this.mode === CameraModeId.HOOD_BUMPER) {
      offsetY = CONFIG.CAMERA.HOOD_OFFSET_Y;
      offsetZ = CONFIG.CAMERA.HOOD_OFFSET_Z;
      lookAheadZ = -36;
      dampingLambda = 42.0;
      fovBoostAdd = 15;
    }

    // Rear-View Look-Back Mirror flip (`[R]`)
    if (this.isRearView) {
      offsetZ = -Math.abs(offsetZ);
      lookAheadZ = 24;
    }

    const boostLift = isBoosting && this.mode === CameraModeId.CHASE_DYNAMIC ? 0.32 : 0;
    if (headingAware) {
      // "behind" is against the horizontal tangent (offsetZ > 0 behind, < 0 in rear view)
      const t = _camFrame.tangent;
      const hl = Math.hypot(t.x, t.z) || 1;
      _vDesiredCamPos.set(
        _vTargetPos.x - (t.x / hl) * offsetZ,
        _vTargetPos.y + offsetY + boostLift,
        _vTargetPos.z - (t.z / hl) * offsetZ
      );
    } else {
      _vDesiredCamPos.set(
        this.mode === CameraModeId.COCKPIT_3D || this.mode === CameraModeId.HOOD_BUMPER
          ? _vTargetPos.x
          : _vTargetPos.x * 0.95 + trackInfo.x * 0.05,
        _vTargetPos.y + offsetY + boostLift,
        _vTargetPos.z + offsetZ
      );
    }

    // 2. Frame-rate independent exponential damping (§12)
    const factor = 1 - Math.exp(-dampingLambda * dt);
    this.camera.position.lerp(_vDesiredCamPos, factor);

    // 3. Dynamic FOV Kick on Boost / Air Brake (§3.3 & §8)
    const baseFov = this.baseFov || CONFIG.CAMERA.BASE_FOV;
    let targetFov = baseFov;
    if (isBoosting) {
      targetFov = baseFov + fovBoostAdd;
    } else if (isBraking) {
      targetFov = baseFov - 4;
    }
    if (this.reducedMotion) targetFov = baseFov;
    this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-8.0 * dt));
    this.camera.updateProjectionMatrix();

    // 4. Look-Ahead Point following 3D track curve ahead
    const lookLift = this.mode === CameraModeId.COCKPIT_3D ? 0.65 : 0.8;
    if (headingAware) {
      // lookAheadZ < 0 means ahead (+s); the rear view flips it to look back down the track
      trackManager.spline.evaluateFrame(/** @type {number} */ (trackS) - lookAheadZ, _camAheadFrame);
      const a = _camAheadFrame.position;
      const t = _camFrame.tangent;
      const reach = -lookAheadZ;
      _vLookAt.set(
        a.x * 0.7 + (_vTargetPos.x + t.x * reach) * 0.3,
        a.y + _camAheadFrame.rampHeight + lookLift,
        a.z * 0.7 + (_vTargetPos.z + t.z * reach) * 0.3
      );
    } else {
      const aheadTrackInfo = trackManager.getTrackTransform(playerPosition.z + lookAheadZ, _aheadTrackTransform);
      _vLookAt.set(
        aheadTrackInfo.x * 0.7 + _vTargetPos.x * 0.3,
        aheadTrackInfo.y + lookLift,
        _vTargetPos.z + lookAheadZ
      );
    }
    this.camera.lookAt(_vLookAt);

    // 5. Dynamic Banking / Roll on Steering & Highway curves (§3.3)
    if (!this.reducedMotion) {
      const rollScale = (this.mode === CameraModeId.COCKPIT_3D || this.mode === CameraModeId.HOOD_BUMPER) ? 0.85 : 0.55;
      const targetRoll = (-playerLateralVelocity * 0.012 + trackInfo.roll * rollScale) * CAMERA_ROLL_GAIN;
      // Smoothed over time and applied about the view axis (valid on any heading). Writing
      // Euler z after lookAt re-applied only a fraction of the roll each frame, so it
      // jittered frame to frame while steering.
      this.customRoll += (targetRoll - this.customRoll) * (1 - Math.exp(-CAMERA_ROLL_LAMBDA * dt));
      this.camera.rotateZ(this.customRoll);
    }

    // 6. Multi-Axis Trauma² Screen Shake (§3.3)
    if (this.trauma > 0.001) {
      const shake = this.trauma * this.trauma;
      const shakeFreq = performance.now() * 0.035;
      const offsetX = Math.sin(shakeFreq) * shake * 0.45;
      const offsetYShake = Math.cos(shakeFreq * 1.3) * shake * 0.45;
      const offsetRoll = Math.sin(shakeFreq * 0.7) * shake * 0.04;

      this.camera.position.x += offsetX;
      this.camera.position.y += offsetYShake;
      this.camera.rotateZ(offsetRoll);

      this.trauma = Math.max(0, this.trauma - dt * 1.55);
    }
  }

  /**
   * Track transform at arc position s (custom loops), filling _camFrame for the caller.
   * @param {number} s
   * @param {{ x: number, y: number, pitch: number, yaw: number, roll: number }} out
   */
  _customTrackInfo(s, out) {
    trackManager.spline.evaluateFrame(s, _camFrame);
    out.x = _camFrame.position.x;
    out.y = _camFrame.position.y + _camFrame.rampHeight;
    out.pitch = _camFrame.pitch + _camFrame.rampSlope * 0.45;
    out.yaw = _camFrame.yaw;
    out.roll = _camFrame.roll;
    return out;
  }

  setHangarMode(active) {
    this.isHangarMode = active;
    this.isPhotoMode = false;
    this.isRearView = false;
    if (!active && this.camera) {
      this.camera.fov = this.baseFov || CONFIG.CAMERA.BASE_FOV;
      this.camera.updateProjectionMatrix();
    }
  }
}

export const cameraSystem = new CameraSystem();
