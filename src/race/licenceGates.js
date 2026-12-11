// @ts-check
/**
 * CYBERDRIVE 2099 — 3D gates for the steer licence drill.
 *
 * Two neon posts per gate at track space (s, d ± halfWidth), standing on the
 * road along its normal. Meshes come from a pool built once (shared geometry,
 * three shared materials), are added to the scene when a gate drill starts and
 * removed when it ends. A gate turns green when cleared and red when missed.
 * Nothing allocates while a drill is running.
 */

import * as THREE from 'three';
import { trackSpline, createTrackFrame } from '../math/spline3d.js';

export const GATE_POST = Object.freeze({
  RADIUS: 0.22,
  HEIGHT: 3.2,
  /** Pool size: enough posts for 8 gates. */
  POOL: 16
});

export const GATE_COLORS = Object.freeze({
  PENDING: 0x00ffff,
  CLEARED: 0x00ff88,
  MISSED: 0xff0055
});

const _frame = createTrackFrame();
const _pos = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** @typedef {import('./licenceRun.js').LicenceObserver} LicenceObserver */

/** @implements {LicenceObserver} */
export class LicenceGates {
  /**
   * @param {THREE.Object3D|null} scene  parent the gates are added to while a drill runs
   * @param {{ spline?: { trackToWorldSpace: Function, evaluateFrame: Function } }} [deps]
   */
  constructor(scene, deps = {}) {
    this.scene = scene;
    this.spline = deps.spline || trackSpline;
    this.root = new THREE.Group();
    this.root.name = 'licence-gates';
    this.geometry = new THREE.CylinderGeometry(GATE_POST.RADIUS, GATE_POST.RADIUS, GATE_POST.HEIGHT, 10, 1, false);
    this.materials = {
      pending: new THREE.MeshBasicMaterial({ color: GATE_COLORS.PENDING, toneMapped: false }),
      cleared: new THREE.MeshBasicMaterial({ color: GATE_COLORS.CLEARED, toneMapped: false }),
      missed: new THREE.MeshBasicMaterial({ color: GATE_COLORS.MISSED, toneMapped: false })
    };
    /** @type {THREE.Mesh[]} */
    this.posts = [];
    for (let i = 0; i < GATE_POST.POOL; i++) {
      const mesh = new THREE.Mesh(this.geometry, this.materials.pending);
      mesh.visible = false;
      mesh.frustumCulled = true;
      this.posts.push(mesh);
      this.root.add(mesh);
    }
    this.activeGates = 0;
  }

  /** @param {import('./licenceRun.js').LicenceRun} run */
  onLicenceStart(run) {
    const gates = run.gates;
    this.hideAll();
    if (gates.length === 0) return;
    const count = Math.min(gates.length, this.posts.length >> 1);
    for (let g = 0; g < count; g++) {
      const gate = gates[g];
      this._placePost(this.posts[g * 2], gate.s, gate.d - gate.halfWidth);
      this._placePost(this.posts[g * 2 + 1], gate.s, gate.d + gate.halfWidth);
    }
    this.activeGates = count;
    if (this.scene && this.root.parent !== this.scene) this.scene.add(this.root);
  }

  /**
   * @param {number} gateIndex
   * @param {boolean} cleared
   */
  onLicenceGate(gateIndex, cleared) {
    if (gateIndex < 0 || gateIndex >= this.activeGates) return;
    const mat = cleared ? this.materials.cleared : this.materials.missed;
    this.posts[gateIndex * 2].material = mat;
    this.posts[gateIndex * 2 + 1].material = mat;
  }

  onLicenceEnd() {
    this.hideAll();
    if (this.root.parent) this.root.parent.remove(this.root);
  }

  hideAll() {
    for (let i = 0; i < this.posts.length; i++) {
      this.posts[i].visible = false;
      this.posts[i].material = this.materials.pending;
    }
    this.activeGates = 0;
  }

  /**
   * Stand a post on the road at (s, d), aligned with the road normal.
   * @param {THREE.Mesh} mesh
   * @param {number} s
   * @param {number} d
   */
  _placePost(mesh, s, d) {
    this.spline.trackToWorldSpace(s, d, 0, _pos);
    this.spline.evaluateFrame(s, _frame);
    mesh.quaternion.setFromUnitVectors(_up, _frame.normal);
    mesh.position.copy(_pos).addScaledVector(_frame.normal, GATE_POST.HEIGHT / 2);
    mesh.material = this.materials.pending;
    mesh.visible = true;
  }

  dispose() {
    this.onLicenceEnd();
    this.geometry.dispose();
    this.materials.pending.dispose();
    this.materials.cleared.dispose();
    this.materials.missed.dispose();
  }
}
