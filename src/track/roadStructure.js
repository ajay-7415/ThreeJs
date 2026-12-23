// @ts-check
/**
 * CYBERDRIVE 2099 — Everything solid around the driving surface: road slab and guardrails.
 * One geometry per road chunk, so one draw call.
 *
 * A structure is a set of ribbons running along the road. Each is given by two points of the
 * cross-section, and a paint per point: how much neon (the circuit's colour), accent (skyway
 * green) and concrete it has. The material mixes the three, so all parts share it.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Bottom of the road slab, below the road without its ramps (m). */
export const ROAD_THICKNESS = 1.1;
const RAIL_HEIGHT = 0.55;
const RAIL_WIDTH = 0.32;

/** @typedef {[number, number, number]} Paint  neon, accent, concrete */
/** @type {Record<string, Paint>} */
export const PAINT = {
  neon: [1, 0, 0],
  neonGlow: [0.3, 0, 0.6],
  concrete: [0, 0, 1],
  dark: [0, 0, 0.35]
};

/**
 * @typedef {object} Ribbon
 * @property {number} side   -1 or 1: `out` counts from that edge of the surface, 0: from the middle
 * @property {[number, number]} a  [out, up] of the first edge
 * @property {[number, number]} b
 * @property {Paint} paintA
 * @property {Paint} paintB
 * @property {boolean} [toBase]  heights below the surface count from the road without its ramps
 */

/** @param {number} side @returns {Ribbon[]} */
const roadSide = (side) => [
  { side, a: [0, 0], b: [0.05, RAIL_HEIGHT], paintA: PAINT.dark, paintB: PAINT.neonGlow },
  { side, a: [0, RAIL_HEIGHT], b: [RAIL_WIDTH, RAIL_HEIGHT], paintA: PAINT.neon, paintB: PAINT.neon },
  { side, a: [RAIL_WIDTH, RAIL_HEIGHT], b: [RAIL_WIDTH, -ROAD_THICKNESS], paintA: PAINT.neonGlow, paintB: PAINT.dark, toBase: true }
];

/** @type {Ribbon[]} */
const ROAD = [
  ...roadSide(-1), ...roadSide(1),
  { side: 0, a: [-1, -ROAD_THICKNESS], b: [1, -ROAD_THICKNESS], paintA: PAINT.dark, paintB: PAINT.dark, toBase: true }
];

const RIBBONS = ROAD;

/** Mixes the three paints. `color` is the circuit's neon. */
export function createStructureMaterial(neonHex) {
  const material = new THREE.MeshBasicMaterial({ color: neonHex, vertexColors: true, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uAccent = { value: new THREE.Color(0x00ff88) };
    shader.uniforms.uConcrete = { value: new THREE.Color(0x24344f) };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uAccent;\nuniform vec3 uConcrete;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vColor.r * diffuse + vColor.g * uAccent + vColor.b * uConcrete;');
  };
  return material;
}

/** @param {number} rows  quads along a chunk */
export function createStructureGeometry(rows) {
  const perRibbon = (rows + 1) * 2;
  const vertices = RIBBONS.length * perRibbon;
  const paint = new Float32Array(vertices * 3);
  const index = new Uint16Array(RIBBONS.length * rows * 6);
  let q = 0;
  RIBBONS.forEach((ribbon, k) => {
    for (let r = 0; r <= rows; r++) {
      const v = k * perRibbon + r * 2;
      paint.set(ribbon.paintA, v * 3);
      paint.set(ribbon.paintB, v * 3 + 3);
      if (r === rows) continue;
      index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], q);
      q += 6;
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(paint, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

/**
 * Write one cross-section. Allocation-free.
 * @param {Float32Array} out  position array
 * @param {number} rows
 * @param {number} r  row
 * @param {ReturnType<typeof import('../math/spline3d.js').createTrackFrame>} frame
 */
export function writeStructureRow(out, rows, r, frame) {
  const perRibbon = (rows + 1) * 2;
  for (let k = 0; k < RIBBONS.length; k++) {
    const ribbon = RIBBONS[k];
    const v = (k * perRibbon + r * 2) * 3;
    writePoint(out, v, ribbon, ribbon.a, frame);
    writePoint(out, v + 3, ribbon, ribbon.b, frame);
  }
}

/**
 * @param {Float32Array} out
 * @param {number} at
 * @param {Ribbon} ribbon
 * @param {[number, number]} point
 * @param {ReturnType<typeof import('../math/spline3d.js').createTrackFrame>} frame
 */
function writePoint(out, at, ribbon, point, frame) {
  const half = frame.halfWidth;
  const d = ribbon.side === 0 ? point[0] * (half + RAIL_WIDTH) : ribbon.side * (half + point[0]);
  const h = point[1] + (ribbon.toBase && point[1] < 0 ? 0 : frame.rampHeight);
  out[at] = frame.position.x + frame.binormal.x * d + frame.normal.x * h;
  out[at + 1] = frame.position.y + frame.binormal.y * d + frame.normal.y * h;
  out[at + 2] = frame.position.z + frame.binormal.z * d + frame.normal.z * h;
}

/**
 * @typedef {{ geometry: THREE.BufferGeometry, paint: Paint }} Part
 * @param {[number, number, number]} center
 * @param {[number, number, number]} size
 * @param {Paint} paint
 * @returns {Part}
 */
export function box(center, size, paint) {
  return { geometry: new THREE.BoxGeometry(...size).translate(...center), paint };
}

/** One geometry for the structure material out of painted parts. @param {Part[]} parts */
export function paintedParts(parts) {
  const geometries = parts.map(({ geometry, paint }) => {
    const n = geometry.attributes.position.count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) colors.set(paint, i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.deleteAttribute('normal');
    geometry.deleteAttribute('uv');
    return geometry;
  });
  const merged = mergeGeometries(geometries);
  for (const g of geometries) g.dispose();
  return merged;
}
