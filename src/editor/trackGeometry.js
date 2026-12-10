// @ts-check
/**
 * CYBERDRIVE 2099 — Editor Track Geometry Sampler
 *
 * Pure-math twin of FrenetTrackSpline's control-point path (no Three.js): the same
 * uniform Catmull-Rom evaluation, the same 20-samples-per-segment length estimate and
 * the same s -> u = s / totalLength mapping, so editor checks see exactly the curve the
 * runtime will drive. Closed loops wrap s; open tracks clamp it.
 *
 * Editor-time code, but queries still reuse scratch objects (§1.2) because the validator
 * calls them thousands of times per pass.
 */

import { buildSplinePoints } from './trackSchema.js';

/** @typedef {import('./trackSchema.js').TrackDef} TrackDef */
/** @typedef {{x: number, y: number, z: number}} Vec3 */

const SAMPLES_PER_SEGMENT = 20; // must match FrenetTrackSpline.setControlPoints

const _a = { x: 0, y: 0, z: 0 };
const _b = { x: 0, y: 0, z: 0 };
const _c = { x: 0, y: 0, z: 0 };

export class TrackSampler {
  /** @param {TrackDef} [def] */
  constructor(def) {
    /** @type {{x: number, y: number, z: number, bank: number}[]} */
    this.points = [];
    this.segCount = 0;
    this.totalLength = 0;
    this.closed = true;
    if (def) this.setTrack(def);
  }

  /** @param {TrackDef} def A sanitized track. */
  setTrack(def) {
    this.points = buildSplinePoints(def);
    this.closed = def.closed;
    this.segCount = this.points.length - 3;
    let total = 0;
    const prev = { x: 0, y: 0, z: 0 };
    const curr = { x: 0, y: 0, z: 0 };
    this._sampleU(0, prev);
    for (let seg = 0; seg < this.segCount; seg++) {
      for (let step = 1; step <= SAMPLES_PER_SEGMENT; step++) {
        this._sampleU((seg + step / SAMPLES_PER_SEGMENT) / this.segCount, curr);
        total += Math.hypot(curr.x - prev.x, curr.y - prev.y, curr.z - prev.z);
        prev.x = curr.x;
        prev.y = curr.y;
        prev.z = curr.z;
      }
    }
    this.totalLength = Math.max(1, total);
    return this;
  }

  /**
   * Wrap (closed) or clamp (open) an arc coordinate into [0, totalLength].
   * @param {number} s
   */
  wrapS(s) {
    const L = this.totalLength;
    if (this.closed) return ((s % L) + L) % L;
    return s < 0 ? 0 : s > L ? L : s;
  }

  /**
   * @param {number} u
   * @returns {{idx: number, t: number}}
   */
  _locate(u) {
    const scaled = Math.max(0, Math.min(this.segCount - 0.00001, u * this.segCount));
    const idx = Math.floor(scaled);
    _loc.idx = idx;
    _loc.t = scaled - idx;
    return _loc;
  }

  /**
   * @param {number} u
   * @param {Vec3} out
   */
  _sampleU(u, out) {
    const { idx, t } = this._locate(u);
    const p0 = this.points[idx];
    const p1 = this.points[idx + 1];
    const p2 = this.points[idx + 2];
    const p3 = this.points[idx + 3];
    const t2 = t * t;
    const t3 = t2 * t;
    out.x = 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
    out.y = 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
    out.z = 0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3);
    return out;
  }

  /**
   * Centerline position at arc coordinate s.
   * @param {number} s
   * @param {Vec3} out
   */
  pointAt(s, out) {
    return this._sampleU(this.wrapS(s) / this.totalLength, out);
  }

  /**
   * Authored bank (radians), linearly interpolated between control points.
   * @param {number} s
   */
  bankAt(s) {
    const { idx, t } = this._locate(this.wrapS(s) / this.totalLength);
    const b1 = this.points[idx + 1].bank;
    const b2 = this.points[idx + 2].bank;
    return b1 + (b2 - b1) * t;
  }

  /**
   * Arc coordinate where the curve passes through authored control point i.
   * @param {number} i
   */
  sAtControlPoint(i) {
    return (i / this.segCount) * this.totalLength;
  }

  /**
   * Signed grade (rise over horizontal run) at s, central difference over +-h.
   * @param {number} s
   * @param {number} [h]
   */
  gradeAt(s, h = 2) {
    this.pointAt(s - h, _a);
    this.pointAt(s + h, _b);
    const run = Math.hypot(_b.x - _a.x, _b.z - _a.z);
    if (run < 1e-6) return _b.y === _a.y ? 0 : Math.sign(_b.y - _a.y) * Infinity;
    return (_b.y - _a.y) / run;
  }

  /**
   * Curve radius at s: circumradius of the points at s-h, s, s+h (Infinity when straight).
   * @param {number} s
   * @param {number} [h]
   */
  radiusAt(s, h = 4) {
    this.pointAt(s - h, _a);
    this.pointAt(s, _b);
    this.pointAt(s + h, _c);
    const abx = _b.x - _a.x, aby = _b.y - _a.y, abz = _b.z - _a.z;
    const acx = _c.x - _a.x, acy = _c.y - _a.y, acz = _c.z - _a.z;
    const bcx = _c.x - _b.x, bcy = _c.y - _b.y, bcz = _c.z - _b.z;
    const cx = aby * acz - abz * acy;
    const cy = abz * acx - abx * acz;
    const cz = abx * acy - aby * acx;
    const twiceArea = Math.hypot(cx, cy, cz);
    if (twiceArea < 1e-9) return Infinity;
    const ab = Math.hypot(abx, aby, abz);
    const ac = Math.hypot(acx, acy, acz);
    const bc = Math.hypot(bcx, bcy, bcz);
    return (ab * ac * bc) / (2 * twiceArea);
  }
}

const _loc = { idx: 0, t: 0 };
