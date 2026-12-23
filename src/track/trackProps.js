// @ts-check
/**
 * CYBERDRIVE 2099 — Objects standing along the road, one InstancedMesh (one draw call) per kind.
 * Every road chunk owns a fixed range of instances and rewrites it when the chunk is recycled,
 * so nothing is allocated while driving.
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { createTrackFrame } from '../math/spline3d.js';

const ARCHES_PER_CHUNK = 3;
/** Every third chunk outside tunnels still gets one arch. */
const LONE_ARCH_EVERY = 3;

const _frame = createTrackFrame();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _one = new THREE.Vector3(1, 1, 1);
const _mat = new THREE.Matrix4();
const _hidden = new THREE.Matrix4().makeScale(0, 0, 0);

export class TrackProps {
  /**
   * @param {number} chunkCount
   * @param {{ archMat: THREE.Material, rampMat: THREE.Material }} materials
   */
  constructor(chunkCount, materials) {
    const width = CONFIG.PHYSICS.MAX_LANE_X * 2 + 4;
    this.root = new THREE.Group();
    this.arches = this._addKind(new THREE.TorusGeometry(width * 0.52, 0.32, 6, 20, Math.PI), materials.archMat, chunkCount * ARCHES_PER_CHUNK);
    this.rampGates = this._addKind(new THREE.BoxGeometry(width * 0.85, 0.35, 2.2), materials.rampMat, chunkCount);
  }

  /**
   * @param {THREE.BufferGeometry} geometry
   * @param {THREE.Material} material
   * @param {number} count
   */
  _addKind(geometry, material, count) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.frustumCulled = false; // spread over the whole visible road
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, _hidden);
    this.root.add(mesh);
    return mesh;
  }

  /**
   * Put the instances of one chunk in place.
   * @param {number} slot  index of the chunk
   * @param {number} startS
   * @param {number} length
   * @param {import('../math/spline3d.js').FrenetTrackSpline} spline
   */
  placeChunk(slot, startS, length, spline) {
    for (let a = 0; a < ARCHES_PER_CHUNK; a++) {
      spline.evaluateFrame(startS + (a / ARCHES_PER_CHUNK) * length, _frame);
      const show = _frame.tunnelFactor > 0.1 || (a === 0 && Math.floor(startS / length) % LONE_ARCH_EVERY === 0);
      this._put(this.arches, slot * ARCHES_PER_CHUNK + a, show, _frame.rampHeight);
    }

    const ramp = this._zoneEndingIn('ramp', startS, length, spline);
    if (ramp) spline.evaluateFrame(startS + ramp.at, _frame);
    this._put(this.rampGates, slot, ramp !== null, _frame.rampHeight + 0.18);
  }

  /** @param {THREE.InstancedMesh} mesh @param {number} index @param {boolean} show @param {number} height above the road at `_frame` */
  _put(mesh, index, show, height) {
    if (show) {
      _pos.copy(_frame.position).addScaledVector(_frame.normal, height);
      _quat.setFromEuler(_euler.set(_frame.pitch, _frame.yaw, _frame.roll));
      mesh.setMatrixAt(index, _mat.compose(_pos, _quat, _one));
    } else {
      mesh.setMatrixAt(index, _hidden);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * @param {string} type
   * @param {number} startS
   * @param {number} length
   * @param {import('../math/spline3d.js').FrenetTrackSpline} spline
   * @returns {{ zone: any, at: number }|null} the zone that ends in this stretch, and where
   */
  _zoneEndingIn(type, startS, length, spline) {
    if (startS + length < 120) return null; // no features on the starting straight
    for (const zone of spline.featureZones) {
      if (zone.type !== type) continue;
      const at = (((zone.endS - startS) % spline.lapLength) + spline.lapLength) % spline.lapLength;
      if (at < length) return { zone, at };
    }
    return null;
  }
}
