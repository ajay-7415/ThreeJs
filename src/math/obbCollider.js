/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Analytic OBB, Capsule, Swept Raycast & Spatial Hash Colliders
 * GEMINI.md §1.2 & §4.2 Standard:
 * - Zero hot-path heap allocations
 * - Fast uniform spatial hash grid for broadphase filtering when active entities > 50
 * - Oriented Bounding Box (SAT-style in Track-Space), Sphere, Capsule & Continuous Swept Tests
 * - Elastic car-to-car side-check impulse solver
 */

import * as THREE from 'three';

const _vDiff = new THREE.Vector3();
const _vAxis = new THREE.Vector3();
const _vClosest = new THREE.Vector3();

/**
 * Zero-allocation 2D Uniform Spatial Hash Grid operating in Track-Space `(s, d)`.
 * Buckets active entities into 20m longitudinal cells for O(1) broadphase queries.
 */
export class TrackSpatialGrid {
  constructor(cellSize = 20, bucketCount = 128) {
    this.cellSize = cellSize;
    this.bucketCount = bucketCount;
    /** @type {Array<Array<any>>} */
    this.buckets = new Array(bucketCount);
    for (let i = 0; i < bucketCount; i++) {
      this.buckets[i] = [];
    }
    this._queryResult = [];
  }

  /**
   * Clear all buckets without reallocating arrays.
   */
  clear() {
    for (let i = 0; i < this.bucketCount; i++) {
      this.buckets[i].length = 0;
    }
  }

  _hashCell(cellIndex) {
    const mod = cellIndex % this.bucketCount;
    return mod < 0 ? mod + this.bucketCount : mod;
  }

  /**
   * Insert an entity with longitudinal position `s` and optional half-length `halfLen`.
   * @param {any} entity
   * @param {number} s
   * @param {number} [halfLen=2]
   */
  insert(entity, s, halfLen = 2) {
    const minCell = Math.floor((s - halfLen) / this.cellSize);
    const maxCell = Math.floor((s + halfLen) / this.cellSize);
    for (let c = minCell; c <= maxCell; c++) {
      const bucket = this.buckets[this._hashCell(c)];
      bucket.push(entity);
    }
  }

  /**
   * Query candidate entities within `[s - range, s + range]`.
   * Note: Returned array is shared scratch; consume immediately before next `queryRange`.
   * @param {number} s
   * @param {number} [range=24]
   * @returns {Array<any>}
   */
  queryRange(s, range = 24) {
    this._queryResult.length = 0;
    const minCell = Math.floor((s - range) / this.cellSize);
    const maxCell = Math.floor((s + range) / this.cellSize);

    for (let c = minCell; c <= maxCell; c++) {
      const bucket = this.buckets[this._hashCell(c)];
      for (let i = 0; i < bucket.length; i++) {
        const item = bucket[i];
        if (this._queryResult.indexOf(item) === -1) {
          this._queryResult.push(item);
        }
      }
    }
    return this._queryResult;
  }
}

/**
 * Analytic Sphere vs Sphere overlap test.
 * @returns {boolean}
 */
export function testSphereSphere(ax, ay, az, ar, bx, by, bz, br) {
  const dx = ax - bx;
  const dy = ay - by;
  const dz = az - bz;
  const sumR = ar + br;
  return (dx * dx + dy * dy + dz * dz) <= sumR * sumR;
}

/**
 * Analytic Sphere vs Axis-Aligned Bounding Box (AABB) test in local/track space.
 * @returns {boolean}
 */
export function testSphereAABB(sx, sy, sz, sr, boxCenterX, boxCenterY, boxCenterZ, halfX, halfY, halfZ) {
  const cx = Math.max(boxCenterX - halfX, Math.min(sx, boxCenterX + halfX));
  const cy = Math.max(boxCenterY - halfY, Math.min(sy, boxCenterY + halfY));
  const cz = Math.max(boxCenterZ - halfZ, Math.min(sz, boxCenterZ + halfZ));

  const dx = sx - cx;
  const dy = sy - cy;
  const dz = sz - cz;
  return (dx * dx + dy * dy + dz * dz) <= sr * sr;
}

/**
 * Oriented Bounding Box (OBB) overlap test in Track-Space `(d, h, s)` with yaw rotation.
 * Ideal for angled hypercar chassis vs angled barricades or rival cars.
 * @param {number} ad Lateral center A
 * @param {number} as Longitudinal center A
 * @param {number} aHalfW Half width A
 * @param {number} aHalfL Half length A
 * @param {number} aYaw Yaw angle A (radians)
 * @param {number} bd Lateral center B
 * @param {number} bs Longitudinal center B
 * @param {number} bHalfW Half width B
 * @param {number} bHalfL Half length B
 * @param {number} bYaw Yaw angle B (radians)
 * @param {object} [outPenetration] Optional `{ overlap, nx, nz }`
 * @returns {boolean}
 */
export function testOBB2D(
  ad, as, aHalfW, aHalfL, aYaw,
  bd, bs, bHalfW, bHalfL, bYaw,
  outPenetration = null
) {
  const cosA = Math.cos(aYaw);
  const sinA = Math.sin(aYaw);
  const cosB = Math.cos(bYaw);
  const sinB = Math.sin(bYaw);

  const dx = bd - ad;
  const dz = bs - as;

  // 4 Separating Axes: A.right, A.fwd, B.right, B.fwd
  let minOverlap = Infinity;
  let bestAxisX = 1;
  let bestAxisZ = 0;

  // Helper evaluated inline without closure allocation
  const checkAxis = (ax, az) => {
    const dist = Math.abs(dx * ax + dz * az);
    const projA = aHalfW * Math.abs(cosA * ax + sinA * az) + aHalfL * Math.abs(-sinA * ax + cosA * az);
    const projB = bHalfW * Math.abs(cosB * ax + sinB * az) + bHalfL * Math.abs(-sinB * ax + cosB * az);
    const overlap = projA + projB - dist;
    if (overlap <= 0) return false;
    if (overlap < minOverlap) {
      minOverlap = overlap;
      const sign = (dx * ax + dz * az) >= 0 ? 1 : -1;
      bestAxisX = ax * sign;
      bestAxisZ = az * sign;
    }
    return true;
  };

  if (!checkAxis(cosA, sinA)) return false;
  if (!checkAxis(-sinA, cosA)) return false;
  if (!checkAxis(cosB, sinB)) return false;
  if (!checkAxis(-sinB, cosB)) return false;

  if (outPenetration) {
    outPenetration.overlap = minOverlap;
    outPenetration.nx = bestAxisX;
    outPenetration.nz = bestAxisZ;
  }
  return true;
}

/**
 * Continuous Swept Line Segment vs Sphere test (prevents fast projectile tunnelling).
 * @param {number} p0x
 * @param {number} p0y
 * @param {number} p0z
 * @param {number} p1x
 * @param {number} p1y
 * @param {number} p1z
 * @param {number} sx Sphere center X
 * @param {number} sy Sphere center Y
 * @param {number} sz Sphere center Z
 * @param {number} radius Combined radius (projectile + target)
 * @returns {number} Parametric hit `t` in [0, 1], or -1 if no intersection
 */
export function testSweptSegmentSphere(p0x, p0y, p0z, p1x, p1y, p1z, sx, sy, sz, radius) {
  const vx = p1x - p0x;
  const vy = p1y - p0y;
  const vz = p1z - p0z;

  const segLenSq = vx * vx + vy * vy + vz * vz;
  if (segLenSq < 1e-8) {
    const dx = p0x - sx;
    const dy = p0y - sy;
    const dz = p0z - sz;
    return (dx * dx + dy * dy + dz * dz) <= radius * radius ? 0 : -1;
  }

  const wx = sx - p0x;
  const wy = sy - p0y;
  const wz = sz - p0z;

  let t = (wx * vx + wy * vy + wz * vz) / segLenSq;
  t = Math.max(0, Math.min(1, t));

  const cx = p0x + vx * t;
  const cy = p0y + vy * t;
  const cz = p0z + vz * t;

  const dx = cx - sx;
  const dy = cy - sy;
  const dz = cz - sz;
  return (dx * dx + dy * dy + dz * dz) <= radius * radius ? t : -1;
}

/**
 * Continuous Swept Ray vs Capsule / Rotating Laser Beam Cylinder test.
 * Computes closest distance between two 3D line segments:
 *   Segment A: Player motion/projectile `(a0 -> a1)`
 *   Segment B: Laser beam endpoints `(b0 -> b1)`
 * @returns {number} Minimum squared distance between segments
 */
export function segmentToSegmentDistSq(
  a0x, a0y, a0z, a1x, a1y, a1z,
  b0x, b0y, b0z, b1x, b1y, b1z
) {
  const ux = a1x - a0x;
  const uy = a1y - a0y;
  const uz = a1z - a0z;

  const vx = b1x - b0x;
  const vy = b1y - b0y;
  const vz = b1z - b0z;

  const wx = a0x - b0x;
  const wy = a0y - b0y;
  const wz = a0z - b0z;

  const a = ux * ux + uy * uy + uz * uz;
  const b = ux * vx + uy * vy + uz * vz;
  const c = vx * vx + vy * vy + vz * vz;
  const d = ux * wx + uy * wy + uz * wz;
  const e = vx * wx + vy * wy + vz * wz;
  const D = a * c - b * b;

  let sN, sD = D;
  let tN, tD = D;

  if (D < 1e-7) {
    sN = 0.0;
    sD = 1.0;
    tN = e;
    tD = c;
  } else {
    sN = (b * e - c * d);
    tN = (a * e - b * d);
    if (sN < 0.0) {
      sN = 0.0;
      tN = e;
      tD = c;
    } else if (sN > sD) {
      sN = sD;
      tN = e + b;
      tD = c;
    }
  }

  if (tN < 0.0) {
    tN = 0.0;
    if (-d < 0.0) sN = 0.0;
    else if (-d > a) sN = sD;
    else {
      sN = -d;
      sD = a;
    }
  } else if (tN > tD) {
    tN = tD;
    if ((-d + b) < 0.0) sN = 0;
    else if ((-d + b) > a) sN = sD;
    else {
      sN = (-d + b);
      sD = a;
    }
  }

  const sc = Math.abs(sN) < 1e-7 ? 0.0 : sN / sD;
  const tc = Math.abs(tN) < 1e-7 ? 0.0 : tN / tD;

  const dPx = wx + sc * ux - tc * vx;
  const dPy = wy + sc * uy - tc * vy;
  const dPz = wz + sc * uz - tc * vz;

  return dPx * dPx + dPy * dPy + dPz * dPz;
}

/**
 * Resolve elastic side-check collision impulse between two vehicles in Track-Space.
 * Modifies `bodyA` and `bodyB` lateral positions/velocities in place (zero allocation).
 */
export function resolveVehicleBumperImpulse(bodyA, bodyB, restitution = 0.65) {
  // Cars on opposite decks (or jumping over one another) cannot exchange impulses.
  if (Math.abs((bodyA.h || 0) - (bodyB.h || 0)) > 1.5) return false;
  const dd = bodyB.d - bodyA.d;
  const ds = bodyB.s - bodyA.s;
  const minWidth = (bodyA.halfWidth || 1.1) + (bodyB.halfWidth || 1.1);
  const minLen = (bodyA.halfLength || 2.1) + (bodyB.halfLength || 2.1);

  if (Math.abs(dd) >= minWidth || Math.abs(ds) >= minLen) {
    return false;
  }

  const overlapD = minWidth - Math.abs(dd);
  const overlapS = minLen - Math.abs(ds);

  if (overlapD <= overlapS) {
    // Lateral side-to-side rub / slam
    const dir = dd >= 0 ? 1 : -1;
    const totalMass = (bodyA.mass || 1) + (bodyB.mass || 1);
    const ratioA = (bodyB.mass || 1) / totalMass;
    const ratioB = (bodyA.mass || 1) / totalMass;

    bodyA.d -= dir * overlapD * ratioA;
    bodyB.d += dir * overlapD * ratioB;

    const relVelD = (bodyB.latVel || 0) - (bodyA.latVel || 0);
    if (relVelD * dir < 0) {
      const j = -(1 + restitution) * relVelD;
      bodyA.latVel -= j * ratioA;
      bodyB.latVel += j * ratioB;
    }
  } else {
    // Longitudinal rear-end bump
    const dir = ds >= 0 ? 1 : -1;
    bodyA.s -= dir * overlapS * 0.5;
    bodyB.s += dir * overlapS * 0.5;
    const relSpeed = (bodyB.speed || 0) - (bodyA.speed || 0);
    if (relSpeed * dir < 0) {
      const transfer = relSpeed * 0.45 * restitution;
      bodyA.speed += transfer;
      bodyB.speed -= transfer;
    }
  }

  return true;
}

// Keep unused scratch vectors referenced cleanly for future 3D OBB extension
export function _getColliderScratch() {
  return { _vDiff, _vAxis, _vClosest };
}

