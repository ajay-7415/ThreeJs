// @ts-check
/**
 * CYBERDRIVE 2099 — The city along the road: buildings and signs, one InstancedMesh (one draw
 * call) each. Both are streamed ahead of the car without allocating anything.
 */

import * as THREE from 'three';
import { createTrackFrame } from '../math/spline3d.js';
import { atmosphere, sceneryRandom } from './atmosphere.js';
import { createTowerGeometry, createTowerMaterial } from './towerModel.js';
import { createSignGeometry, createSignMaterial, writeSignCell, isTallSign, SIGN_KINDS } from './neonSigns.js';

const _frame = createTrackFrame();
const _mat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();

/** Buildings stay until they are this far behind the car (m). */
const KEEP_BEHIND = 60;
/** Half of the road with its rails, and air beside it (m). */
const ROAD_CLEARANCE = 27;

/**
 * Three belts of buildings: roofs below the road, towers beside it, giants behind them.
 * Each belt stands on both sides in turn and is recycled on its own.
 * `top` is the height of the roof above the road, `edge` the distance of the nearest wall.
 */
const BELTS = [
  { count: 56, step: 12, edge: [27, 34], top: [-22, -5], width: [14, 26] },
  { count: 46, step: 15, edge: [36, 62], top: [22, 105], width: [15, 30] },
  { count: 26, step: 27, edge: [95, 190], top: [70, 215], width: [28, 52] }
];

export class MegacityInstancer {
  constructor() {
    this.root = new THREE.Group();
    this.numBillboards = 18;
    /** @type {Array<{ index: number, belt: number, startS: number, s: number, side: number, dist: number, width: number, depth: number, top: number }>} */
    this.towers = [];
    /** @type {Array<{ index: number, startS: number, s: number, side: number, dist: number, height: number, tall: boolean }>} */
    this.billboards = [];
    /** Distance along the road one belt covers. */
    this.beltLength = BELTS.map((b) => b.count * b.step);
    this.boardStep = 38;
  }

  /** @param {import('../math/spline3d.js').FrenetTrackSpline} spline */
  init(spline) {
    this._createTowers();
    this._createSigns();
    this.reset(spline);
  }

  _createTowers() {
    const rnd = sceneryRandom(20992099);
    const between = (/** @type {number[]} */ range, bias = 1) => range[0] + (range[1] - range[0]) * Math.pow(rnd(), bias);
    const total = BELTS.reduce((n, b) => n + b.count, 0);
    const shape = new Float32Array(total * 4);
    const trim = new Float32Array(total * 4);
    BELTS.forEach((belt, k) => {
      for (let i = 0; i < belt.count; i++) {
        const index = this.towers.length;
        const width = between(belt.width);
        const depth = between(belt.width);
        const s = i * belt.step + rnd() * belt.step * 0.6;
        this.towers.push({
          index, belt: k, startS: s, s, side: i % 2 === 0 ? 1 : -1,
          dist: between(belt.edge) + width / 2, width, depth, top: between(belt.top, k === 1 ? 1.4 : 1)
        });
        const stepped = k > 0 && rnd() < 0.7;
        const first = stepped ? 0.45 + rnd() * 0.3 : 0.9;
        shape.set([first, stepped ? first + (1 - first) * (0.4 + rnd() * 0.3) : 0.95, stepped ? 0.66 + rnd() * 0.2 : 0.97, rnd()], index * 4);
        const mast = k > 0 && rnd() < 0.5 ? 12 + rnd() * 26 : 1.5;
        trim.set([mast, k > 0 && rnd() < 0.24 ? 1 : 0, rnd() < 0.42 ? 1 : 0, rnd()], index * 4);
      }
    });
    const geometry = createTowerGeometry();
    geometry.setAttribute('aShape', new THREE.InstancedBufferAttribute(shape, 4));
    geometry.setAttribute('aTrim', new THREE.InstancedBufferAttribute(trim, 4));
    this.towerInstanced = new THREE.InstancedMesh(geometry, createTowerMaterial(), total);
    this.towerInstanced.frustumCulled = false; // spread over the whole visible road
    this.towerInstanced.renderOrder = 10; // behind the road and the cars, which hide a lot of it
    this.root.add(this.towerInstanced);
  }

  _createSigns() {
    const rnd = sceneryRandom(808);
    const cells = new Float32Array(this.numBillboards * 4);
    for (let i = 0; i < this.numBillboards; i++) {
      const kind = (i * 7 + 2) % SIGN_KINDS;
      const s = 70 + i * this.boardStep;
      writeSignCell(kind, cells, i * 4);
      this.billboards.push({
        index: i, startS: s, s, side: i % 2 === 0 ? 1 : -1, tall: isTallSign(kind),
        dist: 31 + rnd() * 4, height: 7 + rnd() * 9
      });
    }
    const geometry = createSignGeometry();
    geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 4));
    this.billboardInstanced = new THREE.InstancedMesh(geometry, createSignMaterial(), this.numBillboards);
    this.billboardInstanced.frustumCulled = false;
    this.billboardInstanced.renderOrder = 9;
    this.root.add(this.billboardInstanced);
  }

  /**
   * Put the city back at the start line. Recycling only moves buildings forward, so without
   * this a new race keeps the last run's buildings: far ahead, and along the old circuit.
   */
  reset(spline) {
    for (const tower of this.towers) tower.s = tower.startS;
    for (const board of this.billboards) board.s = board.startS;
    this.realign(spline);
  }

  /** Move the city along with a road that has changed course, without recycling anything. */
  realign(spline) {
    for (const tower of this.towers) this._placeTower(tower, spline);
    for (const board of this.billboards) this._placeBillboard(board, spline);
    this.towerInstanced.instanceMatrix.needsUpdate = true;
    this.billboardInstanced.instanceMatrix.needsUpdate = true;
  }

  /** Whether a custom track, which may turn back on itself, runs through this place. */
  _blocksRoad(spline, x, z, reach) {
    if (!spline.isCustomTrack) return false;
    const pts = spline.controlPoints;
    const near = (reach + ROAD_CLEARANCE - 2) ** 2;
    for (let i = 1; i < pts.length - 2; i++) {
      const dx = pts[i + 1].x - pts[i].x;
      const dz = pts[i + 1].z - pts[i].z;
      const t = Math.max(0, Math.min(1, ((x - pts[i].x) * dx + (z - pts[i].z) * dz) / (dx * dx + dz * dz || 1)));
      if ((pts[i].x + dx * t - x) ** 2 + (pts[i].z + dz * t - z) ** 2 < near) return true;
    }
    return false;
  }

  _placeTower(b, spline) {
    spline.evaluateFrame(b.s, _frame);
    const foot = atmosphere.uGroundY.value;
    _pos.set(
      _frame.position.x + _frame.binormal.x * b.side * b.dist,
      foot,
      _frame.position.z + _frame.binormal.z * b.side * b.dist
    );
    _quat.setFromEuler(_euler.set(0, _frame.yaw, 0));
    const height = Math.max(4, _frame.position.y + b.top - foot);
    _scale.set(b.width, height, b.depth);
    if (this._blocksRoad(spline, _pos.x, _pos.z, b.width / 2)) _scale.setScalar(0.001);
    this.towerInstanced.setMatrixAt(b.index, _mat.compose(_pos, _quat, _scale));
  }

  _placeBillboard(bd, spline) {
    spline.evaluateFrame(bd.s, _frame);
    _pos.set(
      _frame.position.x + _frame.binormal.x * bd.side * bd.dist,
      _frame.position.y + bd.height,
      _frame.position.z + _frame.binormal.z * bd.side * bd.dist
    );
    _quat.setFromEuler(_euler.set(0, _frame.yaw - bd.side * 0.3, 0));
    if (bd.tall) _scale.set(6, 12, 1);
    else _scale.set(15, 7.5, 1);
    if (this._blocksRoad(spline, _pos.x, _pos.z, 4)) _scale.setScalar(0.001);
    this.billboardInstanced.setMatrixAt(bd.index, _mat.compose(_pos, _quat, _scale));
  }

  /** Stream buildings and signs ahead of `playerS` along `spline`. */
  update(playerS, spline) {
    let moved = false;
    for (let i = 0; i < this.towers.length; i++) {
      const b = this.towers[i];
      const length = this.beltLength[b.belt];
      if (b.s >= playerS - KEEP_BEHIND) continue;
      b.s += length * Math.ceil((playerS - KEEP_BEHIND - b.s) / length);
      this._placeTower(b, spline);
      moved = true;
    }
    if (moved) this.towerInstanced.instanceMatrix.needsUpdate = true;

    moved = false;
    const length = this.numBillboards * this.boardStep;
    for (let i = 0; i < this.billboards.length; i++) {
      const bd = this.billboards[i];
      if (bd.s >= playerS - 25) continue;
      bd.s += length * Math.ceil((playerS - 25 - bd.s) / length);
      this._placeBillboard(bd, spline);
      moved = true;
    }
    if (moved) this.billboardInstanced.instanceMatrix.needsUpdate = true;
  }
}
