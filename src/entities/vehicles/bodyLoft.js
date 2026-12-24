// @ts-check
/**
 * CYBERDRIVE 2099 — Curved car bodies from a few key measurements.
 *
 * A shell is a cross-section swept from nose to tail. `u` runs from the sill (0) over the
 * shoulder to the middle of the car (1), `z` from the nose (negative) to the tail (positive).
 * The bottom edge rises over each wheel, which cuts the wheel arches. Only the right half is
 * calculated; the left is its mirror image.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** @typedef {[number, number][]} Keys  pairs of [z, value], z rising */
/** @typedef {(u: number, z: number, out: THREE.Vector3) => THREE.Vector3} Surface */
/** @typedef {{ z: number, y: number, radius: number }} Arch */

/**
 * Smooth curve through the keys that never overshoots them (monotone cubic).
 * @param {Keys} keys
 * @returns {(z: number) => number}
 */
export function curve(keys) {
  const n = keys.length;
  if (n === 1) return () => keys[0][1];
  const slope = keys.slice(1).map(([z, v], i) => (v - keys[i][1]) / (z - keys[i][0]));
  const tangent = keys.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return slope[n - 2];
    const [a, b] = [slope[i - 1], slope[i]];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (z) => {
    if (z <= keys[0][0]) return keys[0][1];
    if (z >= keys[n - 1][0]) return keys[n - 1][1];
    let i = 0;
    while (z > keys[i + 1][0]) i++;
    const h = keys[i + 1][0] - keys[i][0];
    const t = (z - keys[i][0]) / h;
    const [t2, t3] = [t * t, t * t * t];
    return (2 * t3 - 3 * t2 + 1) * keys[i][1] + (t3 - 2 * t2 + t) * h * tangent[i]
      + (3 * t2 - 2 * t3) * keys[i + 1][1] + (t3 - t2) * h * tangent[i + 1];
  };
}

/** Catmull-Rom through evenly spaced values. @param {number[]} p @param {number} u */
function spline(p, u) {
  const last = p.length - 1;
  const f = Math.min(Math.max(u, 0), 1) * last;
  const i = Math.min(Math.floor(f), last - 1);
  const t = f - i;
  const [b, c] = [p[i], p[i + 1]];
  const a = i > 0 ? p[i - 1] : 2 * b - c;
  const d = i + 2 <= last ? p[i + 2] : 2 * c - b;
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

/**
 * @typedef {object} ShellSpec
 * @property {Keys} width     half the width at the widest point
 * @property {Keys} shoulder  height of the fender line
 * @property {Keys} deck      height in the middle of the bonnet and tail
 * @property {Keys} sill      height of the bottom edge
 * @property {number} [tuck]  how far the bottom edge is drawn in
 * @property {number} [square]  0 round shoulders .. 1 boxy
 * @property {Arch[]} [arches]
 */

/** @param {ShellSpec} spec @returns {Surface} */
export function shellSurface(spec) {
  const [width, shoulder, deck, sill] = [curve(spec.width), curve(spec.shoulder), curve(spec.deck), curve(spec.sill)];
  const { tuck = 0.07, square = 0.4, arches = [] } = spec;
  return (u, z, out) => {
    const w = width(z);
    const top = shoulder(z);
    const mid = deck(z);
    let bottom = sill(z);
    let inset = tuck;
    for (const arch of arches) {
      const dz = z - arch.z;
      if (Math.abs(dz) >= arch.radius) continue;
      const edge = arch.y + Math.sqrt(arch.radius * arch.radius - dz * dz);
      if (edge > bottom) {
        bottom = Math.min(edge, top - 0.07);
        inset = 0;
      }
    }
    const h = top - bottom;
    const x = spline([w - inset, w * 0.992, w, w * (0.955 + 0.03 * square), w * (0.80 + 0.08 * square), w * 0.52, w * 0.26, 0], u);
    const y = spline([bottom, bottom + h * 0.38, bottom + h * 0.72, top - h * 0.06, top, mid + (top - mid) * 0.22, mid + 0.004, mid + 0.012], u);
    return out.set(x, y, z);
  };
}

/**
 * @typedef {object} CabinSpec
 * @property {Keys} width   half the width at the base
 * @property {Keys} height  height above the base
 * @property {number} [taper]  share of the width left at the roof
 */

/** Greenhouse standing on a shell. @param {CabinSpec} spec @param {(z: number) => number} base @returns {Surface} */
export function cabinSurface(spec, base) {
  const [width, height] = [curve(spec.width), curve(spec.height)];
  const taper = spec.taper ?? 0.66;
  return (u, z, out) => {
    const w = width(z);
    const h = height(z);
    const x = spline([w, w * (0.97 - 0.12 * (1 - taper)), w * (0.6 + 0.4 * taper), w * taper, w * taper * 0.55, 0], u);
    const y = spline([-0.05, h * 0.42, h * 0.78, h * 0.94, h * 0.99, h], u);
    return out.set(x, base(z) + y, z);
  };
}

/** Evenly spaced numbers with the breaks among them. @param {number} from @param {number} to @param {number} count @param {number[]} [breaks] */
export function steps(from, to, count, breaks = []) {
  const all = breaks.filter((b) => b > from + 1e-4 && b < to - 1e-4);
  const near = (/** @type {number} */ v) => all.some((b) => Math.abs(b - v) < ((to - from) / count) * 0.35);
  for (let i = 0; i <= count; i++) {
    const v = from + ((to - from) * i) / count;
    if (i === 0 || i === count || !near(v)) all.push(v);
  }
  return all.sort((a, b) => a - b);
}

/** Places along a shell that make its wheel arches round. @param {Arch[]} arches @param {number} count */
export function archSteps(arches, count) {
  const at = [];
  for (const arch of arches) {
    at.push(arch.z - arch.radius - 0.004, arch.z + arch.radius + 0.004);
    for (let i = 0; i <= count; i++) at.push(arch.z - arch.radius * 0.9995 * Math.cos((Math.PI * i) / count));
  }
  return at;
}

const _p = new THREE.Vector3();
const _q = new THREE.Vector3();
const _du = new THREE.Vector3();
const _dz = new THREE.Vector3();

/** @param {Surface} surface @param {number} u @param {number} z @param {THREE.Vector3} out */
function normalAt(surface, u, z, out) {
  const e = 0.012;
  surface(Math.min(1, u + e), z, _du).sub(surface(Math.max(0, u - e), z, _q));
  surface(u, z + e, _dz).sub(surface(u, z - e, _q));
  out.crossVectors(_du, _dz);
  if (u > 0.999) out.x = 0;
  if (out.lengthSq() < 1e-14) out.set(0, 1, 0);
  return out.normalize();
}

/**
 * Both halves of a surface, cut into one geometry per material.
 * @template M
 * @param {Surface} surface
 * @param {number[]} us
 * @param {number[]} zs
 * @param {(u: number, z: number) => M|null} pick  material of the cell around (u, z), null for a hole
 * @param {boolean} [faceted]  flat panels instead of smooth ones
 * @returns {Map<M, THREE.BufferGeometry>}
 */
export function skin(surface, us, zs, pick, faceted = false) {
  const points = [];
  const normals = [];
  for (const z of zs) {
    for (const u of us) {
      surface(u, z, _p);
      points.push(_p.x, _p.y, _p.z);
      normalAt(surface, u, z, _p);
      normals.push(_p.x, _p.y, _p.z);
    }
  }
  /** @type {Map<M, number[]>} */
  const cells = new Map();
  const nu = us.length;
  for (let j = 0; j + 1 < zs.length; j++) {
    for (let i = 0; i + 1 < nu; i++) {
      const material = pick((us[i] + us[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2);
      if (material === null) continue;
      const a = j * nu + i;
      const list = cells.get(material) || [];
      list.push(a, a + 1, a + nu, a + 1, a + nu + 1, a + nu);
      cells.set(material, list);
    }
  }
  const out = new Map();
  for (const [material, index] of cells) out.set(material, mirrored(points, normals, index, faceted));
  return out;
}

/**
 * The part of a mesh its index uses, and its mirror image across x = 0.
 * @param {number[]} points
 * @param {number[]} normals
 * @param {number[]} index
 * @param {boolean} faceted
 */
function mirrored(points, normals, index, faceted) {
  const slot = new Map();
  /** @type {number[]} */
  const position = [];
  /** @type {number[]} */
  const normal = [];
  /** @type {number[]} */
  const tris = [];
  for (const i of index) {
    if (!slot.has(i)) {
      slot.set(i, slot.size);
      position.push(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
      normal.push(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]);
    }
    tris.push(slot.get(i));
  }
  const n = slot.size;
  for (let i = 0; i < n; i++) {
    position.push(-position[i * 3], position[i * 3 + 1], position[i * 3 + 2]);
    normal.push(-normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]);
  }
  for (let t = 0, end = tris.length; t < end; t += 3) tris.push(tris[t] + n, tris[t + 2] + n, tris[t + 1] + n);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setIndex(tris);
  if (!faceted) return g;
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  g.dispose();
  return flat;
}

/**
 * Close the end of a shell with a flat panel, set back into the body.
 * @param {Surface} surface
 * @param {number[]} us
 * @param {number} z
 * @param {number} depth  how far the panel is set back
 * @param {1|-1} facing   1 the tail, -1 the nose
 * @returns {{ rim: THREE.BufferGeometry, panel: THREE.BufferGeometry }}
 */
export function endCap(surface, us, z, depth, facing) {
  const outline = us.map((u) => surface(u, z, new THREE.Vector3()));
  const bottom = outline[0].y;
  const middle = (bottom + outline[outline.length - 1].y) / 2;
  const inner = outline.map((p) => new THREE.Vector3(p.x * 0.955, middle + (p.y - middle) * 0.88, z - facing * depth));
  const floor = inner[0].y;
  const [rim, panel] = [[], []];
  /** @param {number[]} out @param {THREE.Vector3[]} quad */
  const quad = (out, [a, b, c, d]) => {
    const order = facing > 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
    for (const p of order) out.push(p.x, p.y, p.z);
    for (let i = order.length - 1; i >= 0; i--) out.push(-order[i].x, order[i].y, order[i].z);
  };
  for (let i = 0; i + 1 < us.length; i++) {
    quad(rim, [outline[i], outline[i + 1], inner[i + 1], inner[i]]);
    const [p, q] = [inner[i], inner[i + 1]];
    if (p.x - q.x < 1e-3) continue;
    quad(panel, [new THREE.Vector3(q.x, floor, p.z), new THREE.Vector3(p.x, floor, p.z), p, q]);
  }
  const build = (/** @type {number[]} */ data) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(data, 3));
    g.computeVertexNormals();
    return g;
  };
  return { rim: build(rim), panel: build(panel) };
}

/**
 * A bar bent along a line in the x-y plane: light strips and splitter blades.
 * @param {[number, number][]} line  from left to right
 * @param {number} z
 * @param {number} height
 * @param {number} depth
 * @param {(t: number) => number} [sweep]  extra z along the line, t 0..1
 */
export function bentBar(line, z, height, depth, sweep = () => 0) {
  const pieces = [];
  const [a, b, side, up] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i + 1 < line.length; i++) {
    a.set(line[i][0], line[i][1], z + sweep(i / (line.length - 1)));
    b.set(line[i + 1][0], line[i + 1][1], z + sweep((i + 1) / (line.length - 1)));
    side.subVectors(b, a);
    const length = side.length();
    side.divideScalar(length);
    up.crossVectors(_dz.set(0, 0, 1), side).normalize();
    const g = new THREE.BoxGeometry(length + height * 0.25, height, depth);
    g.applyMatrix4(new THREE.Matrix4().makeBasis(side, up, _dz.crossVectors(side, up)).setPosition(a.add(b).multiplyScalar(0.5)));
    pieces.push(g);
  }
  const merged = mergeGeometries(pieces);
  for (const g of pieces) g.dispose();
  return merged;
}

/**
 * Wing blade with a rounded nose, thin tail and drooping tips.
 * @param {number} span
 * @param {number} chord
 * @param {number} thickness
 * @param {{ droop?: number, sweep?: number, segments?: number }} [shape]
 */
export function blade(span, chord, thickness, { droop = 0, sweep = 0, segments = 8 } = {}) {
  const outline = [[-0.5, 0], [-0.42, 0.42], [-0.2, 0.55], [0.15, 0.4], [0.5, 0.1], [0.5, -0.05], [0, -0.35], [-0.42, -0.35]];
  const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(-z * chord, y * thickness)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: span, steps: segments, bevelEnabled: false });
  g.rotateY(Math.PI / 2).translate(-span / 2, 0, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = Math.abs(p.getX(i)) / (span / 2);
    p.setY(i, p.getY(i) - droop * t * t);
    p.setZ(i, p.getZ(i) + sweep * t * t);
  }
  g.computeVertexNormals();
  return g;
}
