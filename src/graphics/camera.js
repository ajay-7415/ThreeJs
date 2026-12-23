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

/** Base showroom radius in meters, extended for narrow previews. */
const HANGAR_ORBIT_RADIUS = 7.8;
/** Chase-camera roll: share of the steering/banking roll applied, and its smoothing rate (1/s). */
const CAMERA_ROLL_GAIN = 0.35;
const CAMERA_ROLL_LAMBDA = 6;

/** Jumps: the camera trails the car's vertical speed (seconds), and rides lower and calmer in steady mode. */
const AIR_LAG = 0.05;
const AIR_LAG_STEADY = 0.02;
const AIR_LAG_MAX = 1.1;
const AIR_LAMBDA = 9;
/** Room between the camera and the underside of the skyway, its sides, and the road (m). */
const CEILING_ROOM = 0.3;
const DECK_SIDE_ROOM = 0.6;
const MIN_CAMERA_HEIGHT = 0.8;
const DUCK_LAMBDA = 20;
/** Share of a fall into a gap that the camera does not follow: it looks down after the car. */
const FALL_HOLD = 0.6;

const _vTargetPos = new THREE.Vector3();
const _vDesiredCamPos = new THREE.Vector3();
const _vLookAt = new THREE.Vector3();
// Custom (editor) loops can face any heading: the chase camera follows the track frame.
const _camFrame = createTrackFrame();
const _camAheadFrame = createTrackFrame();
const _camBehindFrame = createTrackFrame();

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
    this.reducedMotion = true;
    this.followOffset = new THREE.Vector3();
    this.aimOffset = new THREE.Vector3();
    /** How far the camera is behind the car's vertical movement (m). */
    this.airOffset = 0;
    /** How far the camera is lowered to stay under the skyway with the car (m). */
    this.duck = 0;
    this.resetFollow = true;
    this.isHangarMode = true;
    this.hangarOrbitAngle = -0.95;
    this.viewportWidth = 1280;
    this.viewportHeight = 720;
    this.hangarRadius = HANGAR_ORBIT_RADIUS;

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
    this.viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth;
    this.viewportHeight = this.viewportWidth / aspect;
    this.camera.position.set(0, 4, 10);
    this.camera.lookAt(0, 0, -10);

    this.shakeIntensitySetting = (saveSystem.getSetting('shakeIntensity') ?? 80) / 100;
    this.baseFov = Number(saveSystem.getSetting('baseFov') || CONFIG.CAMERA.BASE_FOV);
    this.reducedMotion = saveSystem.getSetting('steadyCamera') !== false;

    const savedMode = saveSystem.getSetting('cameraMode');
    if (savedMode && PLAYABLE_CAMERA_MODES.indexOf(savedMode) !== -1) {
      this.modeIndex = PLAYABLE_CAMERA_MODES.indexOf(savedMode);
      this.mode = savedMode;
    }

    eventBus.on(Events.SHAKE_CAMERA, (amount = 0.5) => {
      this.addTrauma(amount);
    });

    // The car is somewhere else at once: go there instead of flying after it.
    eventBus.on(Events.GAP_RESPAWN, () => { this.resetFollow = true; });

    eventBus.on(Events.CAMERA_MODE_CYCLE, () => {
      this.cycleMode();
    });

    eventBus.on(Events.REAR_VIEW_TOGGLE, (lookingBack) => {
      if (this.isRearView !== !!lookingBack) this.resetFollow = true;
      this.isRearView = !!lookingBack;
    });

    eventBus.on('SETTINGS_CHANGED', () => {
      this.shakeIntensitySetting = (saveSystem.getSetting('shakeIntensity') ?? 80) / 100;
      this.baseFov = Number(saveSystem.getSetting('baseFov') || CONFIG.CAMERA.BASE_FOV);
      this.reducedMotion = saveSystem.getSetting('steadyCamera') !== false;
      if (this.reducedMotion || this.shakeIntensitySetting === 0) this.trauma = 0;
      if (this.reducedMotion) this.customRoll = 0;
    });
  }

  cycleMode() {
    this.resetFollow = true;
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
      this.resetFollow = true;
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
    if (this.reducedMotion || !this.shakeIntensitySetting) return;
    this.trauma = Math.min(1.0, this.trauma + amount * this.shakeIntensitySetting);
  }

  setAspect(width, height) {
    if (!this.camera || width <= 0 || height <= 0) return;
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.camera.aspect = width / height;
    this.camera.clearViewOffset();
    if (!this.isHangarMode) return;

    // At wide sizes the preview sits between two panels. On smaller screens
    // its center is above the controls, in the space reserved by .grid-setup.
    const compact = width < 1080;
    const panel = Math.min(384, Math.max(320, width * 0.25));
    const space = Math.max(1, compact ? width - 32 : width * 0.94 - 2 * panel);
    const previewHeight = Math.min(260, Math.max(136, height * 0.24));
    const scale = compact ? Math.min(space / 6.4, previewHeight / 2.9) : space / 6.4;
    const focalLength = height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    this.hangarRadius = Math.max(HANGAR_ORBIT_RADIUS, focalLength / scale);
    if (compact && height > 500) {
      const centerY = (width < 720 ? 128 : 80) + previewHeight / 2;
      this.camera.setViewOffset(width, height, 0, height / 2 - centerY, width, height);
    }
  }

  /**
   * With the car under the skyway the camera has to be there too, or the deck hides the car.
   * @param {number} dt
   * @param {number} s  of the car
   * @param {number} behind  distance of the camera behind it
   */
  _duckUnderSkyway(dt, s, behind) {
    let excess = 0;
    const carHeight = _vTargetPos.y - _camFrame.position.y;
    if (_camFrame.splitFactor > 0 && carHeight < _camFrame.splitUpperY - CONFIG.PHYSICS.SKYWAY_THICKNESS) {
      const frame = trackManager.spline.evaluateFrame(Math.max(0, s - behind), _camBehindFrame);
      const { position } = this.camera;
      const across = (position.x - frame.position.x) * frame.binormal.x + (position.z - frame.position.z) * frame.binormal.z;
      if (frame.splitFactor > 0 && Math.abs(across) < CONFIG.PHYSICS.SKYWAY_HALF_WIDTH + DECK_SIDE_ROOM) {
        const ceiling = Math.max(MIN_CAMERA_HEIGHT, frame.splitUpperY - CONFIG.PHYSICS.SKYWAY_THICKNESS - CEILING_ROOM);
        excess = Math.max(0, position.y - frame.position.y - ceiling);
      }
    }
    this.duck = this.resetFollow ? excess : this.duck + (excess - this.duck) * (1 - Math.exp(-DUCK_LAMBDA * dt));
    this.camera.position.y -= this.duck;
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} [playerPosition]
   * @param {number} [playerLateralVelocity]
   * @param {boolean} [isBoosting]
   * @param {boolean} [isBraking]
   * @param {number} [trackS] player arc position; used on custom loops where forward is not -z
   * @param {number} [verticalVelocity] of the car against the road, while it is in the air (m/s)
   * @param {number} [fallDepth] how far the car is below the road (m)
   */
  update(dt, playerPosition, playerLateralVelocity = 0, isBoosting = false, isBraking = false, trackS = undefined, verticalVelocity = 0, fallDepth = 0) {
    if (!this.camera) return;

    if (this.isHangarMode) {
      if (!this.reducedMotion) this.hangarOrbitAngle += dt * 0.18;
      const radius = this.hangarRadius;
      const sx = Math.sin(this.hangarOrbitAngle);
      const cz = Math.cos(this.hangarOrbitAngle);
      this.camera.position.set(sx * radius, 0.55 + radius * 0.24, cz * radius);
      this.camera.lookAt(0, 0.55, 0);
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
    const s = headingAware ? trackS : Math.max(0, -playerPosition.z);
    trackManager.spline.evaluateFrame(s, _camFrame);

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

    const boostLift = !this.reducedMotion && isBoosting && this.mode === CameraModeId.CHASE_DYNAMIC ? 0.32 : 0;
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
          : _vTargetPos.x * 0.95 + _camFrame.position.x * 0.05,
        _vTargetPos.y + offsetY + boostLift,
        _vTargetPos.z + offsetZ
      );
    }

    // Smooth the offset, never the car's forward travel or last frame's impact shake.
    // Otherwise frame-time variations change the distance to the car even at constant speed.
    const factor = this.resetFollow ? 1 : 1 - Math.exp(-dampingLambda * dt);
    this.followOffset.lerp(_vDesiredCamPos.sub(_vTargetPos), factor);
    this.camera.position.copy(_vTargetPos).add(this.followOffset);

    // The car rises ahead of the camera and drops back into view as it lands.
    const rigid = this.mode === CameraModeId.COCKPIT_3D || this.mode === CameraModeId.HOOD_BUMPER;
    if (!rigid) this.camera.position.y += fallDepth * FALL_HOLD;
    if (fallDepth > 0) verticalVelocity = 0;
    const lag = rigid ? 0 : THREE.MathUtils.clamp(-verticalVelocity * (this.reducedMotion ? AIR_LAG_STEADY : AIR_LAG), -AIR_LAG_MAX, AIR_LAG_MAX);
    this.airOffset = this.resetFollow ? 0 : this.airOffset + (lag - this.airOffset) * (1 - Math.exp(-AIR_LAMBDA * dt));
    this.camera.position.y += this.airOffset;
    this._duckUnderSkyway(dt, s, offsetZ);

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
    // Use the centerline grade relative to the car. A ramp lip disappearing
    // ahead of the car must not pull the view down before takeoff.
    trackManager.spline.evaluateFrame(s - lookAheadZ, _camAheadFrame);
    const a = _camAheadFrame.position;
    const t = _camFrame.tangent;
    _vLookAt.set(
      (a.x - _vTargetPos.x) * 0.7 - (headingAware ? t.x * lookAheadZ * 0.3 : 0),
      a.y - _camFrame.position.y + lookLift - 0.45,
      headingAware ? (a.z - _vTargetPos.z) * 0.7 - t.z * lookAheadZ * 0.3 : lookAheadZ
    );
    this.aimOffset.lerp(_vLookAt, this.resetFollow ? 1 : 1 - Math.exp(-9 * dt));
    this.resetFollow = false;
    this.camera.lookAt(_vLookAt.copy(_vTargetPos).add(this.aimOffset));

    // 5. Dynamic Banking / Roll on Steering & Highway curves (§3.3)
    if (!this.reducedMotion) {
      const rollScale = (this.mode === CameraModeId.COCKPIT_3D || this.mode === CameraModeId.HOOD_BUMPER) ? 0.85 : 0.55;
      const targetRoll = (-playerLateralVelocity * 0.012 + _camFrame.roll * rollScale) * CAMERA_ROLL_GAIN;
      // Smoothed over time and applied about the view axis (valid on any heading). Writing
      // Euler z after lookAt re-applied only a fraction of the roll each frame, so it
      // jittered frame to frame while steering.
      this.customRoll += (targetRoll - this.customRoll) * (1 - Math.exp(-CAMERA_ROLL_LAMBDA * dt));
      this.camera.rotateZ(this.customRoll);
    }

    // 6. Multi-Axis Trauma² Screen Shake (§3.3)
    if (!this.reducedMotion && this.trauma > 0.001) {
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

  setHangarMode(active) {
    this.resetFollow = true;
    this.trauma = 0;
    this.customRoll = 0;
    this.hangarOrbitAngle = -0.95;
    this.isHangarMode = active;
    this.isPhotoMode = false;
    this.isRearView = false;
    if (this.camera) {
      this.camera.fov = active ? 42 : (this.baseFov || CONFIG.CAMERA.BASE_FOV);
      this.setAspect(this.viewportWidth, this.viewportHeight);
    }
  }
}

export const cameraSystem = new CameraSystem();
