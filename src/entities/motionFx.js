// @ts-check
/**
 * CYBERDRIVE 2099 — Effects that show how the player's car moves: dodge trails.
 * Everything goes through the pooled particle bursts, so nothing is allocated per frame and
 * the amount follows the quality tier.
 */

import * as THREE from 'three';
import { particleSystem, BurstColor } from './particles.js';
import { eventBus, Events } from '../core/eventBus.js';

/** Trail particles per second at full quality. */
const TRAIL_RATE = 260;

const _right = new THREE.Vector3();

export class MotionFx {
  /** @param {{ particles?: typeof particleSystem, bus?: typeof eventBus }} [deps] */
  constructor(deps = {}) {
    this.particles = deps.particles || particleSystem;
    this.last = new THREE.Vector3();
    this._trailDebt = 0;
    (deps.bus || eventBus).on(Events.PERFECT_DODGE, () => {
      this.particles.burst(this.last.x, this.last.y, this.last.z, 0, 4, 0, 11, BurstColor.DODGE, 0.45, 6, 26);
    });
  }

  /** Call after teleporting the car, so no trail is drawn between the two places. @param {THREE.Vector3} position */
  reset(position) {
    this.last.copy(position);
    this._trailDebt = 0;
  }

  /**
   * Once per frame, after the car has been placed.
   * @param {number} dt
   * @param {import('./player.js').PlayerVessel} vessel
   */
  update(dt, vessel) {
    const pos = vessel.renderPosition;
    const p = vessel.physics;
    _right.set(1, 0, 0).applyQuaternion(vessel.meshGroup.quaternion);
    if (p.isDodging) this._emitTrail(dt, pos, p.dodgeDir, vessel.engineColor);
    else this._trailDebt = 0;
    this.last.copy(pos);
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
