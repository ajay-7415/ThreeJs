// @ts-check
/**
 * CYBERDRIVE 2099 — Effects that show how the player's car moves: dodge trails, landing dust and
 * sparks, and a ring on the road under a car in the air that shows where it will come down.
 * Particles all go through the pooled particle bursts, so nothing is allocated per frame and
 * the amount follows the quality tier.
 */

import * as THREE from 'three';
import { particleSystem, BurstColor } from './particles.js';
import { eventBus, Events } from '../core/eventBus.js';
import { trackSpline, createTrackFrame } from '../math/spline3d.js';
import { cameraSystem } from '../graphics/camera.js';
import { CONFIG, CameraModeId } from '../config/constants.js';

/** Trail particles per second at full quality. */
const TRAIL_RATE = 260;

/** Distance from the middle of the car to its wheels (m). */
const HALF_TRACK = 0.95;
/** Height of the car's origin above the road (m). */
const RIDE_HEIGHT = 0.45;
/** Height (m) at which the landing ring is at its brightest. */
const RING_FULL_HEIGHT = 2;

const _right = new THREE.Vector3();
const _back = new THREE.Vector3();
const _heading = new THREE.Quaternion();
const _forward = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const _basis = new THREE.Matrix4();
const _frame = createTrackFrame();

export class MotionFx {
  /** @param {{ particles?: typeof particleSystem, bus?: typeof eventBus }} [deps] */
  constructor(deps = {}) {
    this.particles = deps.particles || particleSystem;
    this.last = new THREE.Vector3();
    this._trailDebt = 0;
    this._landingImpact = 0;

    this.ringMat = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    });
    const ring = new THREE.RingGeometry(1.15, 1.45, 32);
    ring.rotateX(-Math.PI / 2);
    /** Add to the scene. Hidden, so not drawn, while the car is on the road. */
    this.ring = new THREE.Mesh(ring, this.ringMat);
    this.ring.visible = false;

    const bus = deps.bus || eventBus;
    bus.on(Events.AIRBORNE_LAUNCH, () => this._kickUp(1.5, 0));
    bus.on(Events.AIRBORNE_LANDING, (impact) => { this._landingImpact = impact; });
    bus.on(Events.PERFECT_DODGE, () => {
      this.particles.burst(this.last.x, this.last.y, this.last.z, 0, 4, 0, 11, BurstColor.DODGE, 0.45, 6, 26);
    });
  }

  /** Call after teleporting the car, so no trail is drawn between the two places. @param {THREE.Vector3} position */
  reset(position) {
    this.last.copy(position);
    this._trailDebt = 0;
    this._landingImpact = 0;
    this.ring.visible = false;
  }

  /**
   * Once per frame, after the car has been placed.
   * @param {number} dt
   * @param {import('./player.js').PlayerVessel} vessel
   */
  update(dt, vessel) {
    const pos = vessel.renderPosition;
    const p = vessel.physics;
    vessel.setCockpitVisible?.(cameraSystem.mode === CameraModeId.COCKPIT_3D && !cameraSystem.isRearView);
    // Streaks follow the car's direction, but not its rolls and somersaults
    _forward.set(0, 0, -1).applyQuaternion(vessel.meshGroup.quaternion);
    _heading.setFromAxisAngle(UP, Math.atan2(-_forward.x, -_forward.z));
    this.particles.driveStreaks(dt, pos, _heading, vessel.forwardVelocity || 0, cameraSystem.reducedMotion);
    _right.set(1, 0, 0).applyQuaternion(vessel.meshGroup.quaternion);
    if (p.isDodging) this._emitTrail(dt, pos, p.dodgeDir, vessel.engineColor);
    else this._trailDebt = 0;
    this.last.copy(pos);
    if (this._landingImpact > 0) {
      this._kickUp(2 + this._landingImpact * 0.18, this._landingImpact);
      this._landingImpact = 0;
    }
    this._updateRing(vessel);
  }

  /**
   * Dust from under the wheels; a hard landing also strikes sparks.
   * @param {number} push  sideways speed of the dust (m/s)
   * @param {number} impact  vertical speed of the landing (m/s), 0 for a take-off
   */
  _kickUp(push, impact) {
    for (let side = -1; side <= 1; side += 2) {
      const x = this.last.x + _right.x * side * HALF_TRACK;
      const y = this.last.y + _right.y * side * HALF_TRACK - RIDE_HEIGHT + 0.1;
      const z = this.last.z + _right.z * side * HALF_TRACK;
      const vx = _right.x * side * push;
      const vz = _right.z * side * push;
      this.particles.burst(x, y, z, vx, 1.6, vz, 2.2, BurstColor.DUST, 0.55, 1.5, impact > 0 ? 14 : 5);
      if (impact > 12) this.particles.burst(x, y, z, vx * 2, 3.5, vz * 2, 5, BurstColor.SPARK, 0.35, 18, 9);
    }
  }

  /** @param {import('./player.js').PlayerVessel} vessel */
  _updateRing(vessel) {
    const p = vessel.physics;
    if (p.isAirborne) trackSpline.evaluateFrame(vessel.renderS, _frame);
    this.ring.visible = p.isAirborne && !_frame.gap; // no road, no ring
    if (!this.ring.visible) return;
    const elevation = p.h + p.rampHeight;
    const overDeck = _frame.splitFactor > 0 && Math.abs(p.d) <= CONFIG.PHYSICS.SKYWAY_HALF_WIDTH && elevation >= _frame.splitUpperY;
    const surface = overDeck ? _frame.splitUpperY : _frame.rampHeight;
    const height = Math.max(0, elevation - surface);
    this.ring.position.copy(_frame.position).addScaledVector(_frame.binormal, p.d).addScaledVector(_frame.normal, surface + 0.08);
    this.ring.quaternion.setFromRotationMatrix(_basis.makeBasis(_frame.binormal, _frame.normal, _back.copy(_frame.tangent).negate()));
    this.ring.scale.setScalar(1 + height * 0.09);
    this.ringMat.color.copy(vessel.engineColor);
    this.ringMat.opacity = 0.75 * Math.min(1, height / RING_FULL_HEIGHT);
  }

  /**
   * Streaks along the path driven since the last frame, so the trail is as dense at 30 fps as at 144.
   * @param {number} dt
   * @param {THREE.Vector3} pos
   * @param {number} dir
   * @param {THREE.Color} color
   */
  _emitTrail(dt, pos, dir, color) {
    this._trailDebt += TRAIL_RATE * this.particles.qualityScale * dt;
    const last = this.last;
    while (this._trailDebt >= 1) {
      this._trailDebt--;
      const k = Math.random();
      const across = (Math.random() - 0.5) * 1.8;
      const push = -dir * (4 + Math.random() * 5);
      this.particles.emit(
        last.x + (pos.x - last.x) * k + _right.x * across,
        last.y + (pos.y - last.y) * k + _right.y * across + (Math.random() - 0.5) * 0.5,
        last.z + (pos.z - last.z) * k + _right.z * across,
        _right.x * push, _right.y * push, _right.z * push,
        color, 0.3 + Math.random() * 0.2, 0
      );
    }
  }
}

export const motionFx = new MotionFx();
