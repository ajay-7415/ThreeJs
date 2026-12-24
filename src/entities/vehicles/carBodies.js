// @ts-check
/**
 * CYBERDRIVE 2099 — The bodies of the eight hypercars and of the traffic.
 * Lengths in metres; the origin is 0.45 m above the road, the nose points to -z.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { archSteps, bentBar, cabinSurface, curve, endCap, shellSurface, skin, steps } from './bodyLoft.js';

/** @typedef {import('./bodyLoft.js').ShellSpec} ShellSpec */
/** @typedef {import('./bodyLoft.js').CabinSpec} CabinSpec */
/** @typedef {{ x: number, z: number, radius: number, width: number, camber?: number }} Wheel */

/**
 * @typedef {object} BodySpec
 * @property {[number, number]} length  z of nose and tail
 * @property {ShellSpec} shell
 * @property {CabinSpec & { z: [number, number], roof: [number, number] }} [cabin]
 * @property {Wheel} front
 * @property {Wheel} rear
 * @property {number[]} [axles]     z of further axles, with the rear wheels
 * @property {boolean} [openWheels]
 * @property {boolean} [faceted]
 * @property {[number, number]} [intake]  z range of the dark air intake in the side
 * @property {number} [stripe]      width of the stripe over the car, 0..1 of the half section
 * @property {{ y: number, drop?: number, height?: number, inset?: number, split?: boolean }} tail  the light bar
 * @property {{ x: number, y: number, r: number }[]} exhausts
 * @property {{ y: number, z: number, span: number }} wing
 */

/** @type {BodySpec[]} */
export const CAR_BODIES = [
  { // APEX V12: mid-engined wedge
    length: [-2.24, 2.2],
    shell: {
      width: [[-2.24, 0.66], [-2.0, 0.88], [-1.34, 1.04], [-0.35, 0.95], [0.5, 1.0], [1.3, 1.12], [1.9, 1.07], [2.2, 0.99]],
      shoulder: [[-2.24, -0.08], [-1.9, 0.12], [-1.3, 0.33], [-0.5, 0.23], [0.4, 0.31], [1.22, 0.47], [1.85, 0.41], [2.2, 0.38]],
      deck: [[-2.24, -0.1], [-1.9, 0.03], [-1.2, 0.18], [-0.6, 0.27], [0.6, 0.32], [1.4, 0.35], [2.2, 0.36]],
      sill: [[-2.24, -0.2], [-1.9, -0.31], [1.7, -0.31], [2.2, -0.16]]
    },
    cabin: {
      z: [-1.06, 1.5], roof: [-0.2, 0.42], taper: 0.62,
      width: [[-1.06, 0.62], [-0.5, 0.76], [0.2, 0.8], [0.9, 0.7], [1.5, 0.46]],
      height: [[-1.06, 0.0], [-0.55, 0.25], [-0.08, 0.41], [0.35, 0.4], [0.9, 0.24], [1.5, 0.0]]
    },
    front: { x: 0.92, z: -1.34, radius: 0.37, width: 0.27 },
    rear: { x: 0.95, z: 1.3, radius: 0.4, width: 0.36 },
    intake: [0.24, 0.8],
    stripe: 0.12,
    tail: { y: 0.26, drop: 0.1 },
    exhausts: [{ x: 0.17, y: 0.06, r: 0.1 }],
    wing: { y: 0.4, z: 1.84, span: 1.94 }
  },
  { // VIPER STRADA: open-wheel single-seater
    length: [-2.5, 2.05],
    openWheels: true,
    shell: {
      width: [[-2.5, 0.14], [-1.9, 0.23], [-1.1, 0.33], [-0.6, 0.44], [-0.3, 0.84], [0.3, 0.92], [1.0, 0.76], [1.5, 0.42], [2.05, 0.3]],
      shoulder: [[-2.5, -0.09], [-1.6, 0.06], [-0.8, 0.13], [-0.2, 0.17], [0.6, 0.15], [1.3, 0.12], [2.05, 0.18]],
      deck: [[-2.5, -0.07], [-1.6, 0.12], [-0.7, 0.24], [0.0, 0.3], [0.6, 0.42], [1.2, 0.36], [2.05, 0.2]],
      sill: [[-2.5, -0.16], [-1.4, -0.2], [-0.5, -0.32], [1.4, -0.32], [2.05, -0.1]],
      square: 0.1, tuck: 0.16
    },
    cabin: {
      z: [-0.75, 1.3], roof: [0.02, 1.1], taper: 0.55,
      width: [[-0.75, 0.24], [-0.2, 0.36], [0.4, 0.33], [1.3, 0.12]],
      height: [[-0.75, 0.0], [-0.2, 0.25], [0.2, 0.36], [0.6, 0.3], [1.3, 0.0]]
    },
    front: { x: 0.98, z: -1.48, radius: 0.4, width: 0.34 },
    rear: { x: 0.97, z: 1.4, radius: 0.43, width: 0.42 },
    stripe: 0.2,
    tail: { y: 0.12, height: 0.12 },
    exhausts: [{ x: 0, y: 0.0, r: 0.15 }],
    wing: { y: 0.42, z: 1.88, span: 1.96 }
  },
  { // TITAN INTERCEPTOR: wide muscle fastback
    length: [-2.3, 2.26],
    shell: {
      width: [[-2.3, 0.94], [-2.1, 1.05], [-1.35, 1.17], [-0.4, 1.06], [0.5, 1.09], [1.35, 1.22], [2.0, 1.16], [2.26, 1.1]],
      shoulder: [[-2.3, 0.1], [-2.1, 0.27], [-1.35, 0.42], [-0.4, 0.36], [0.5, 0.4], [1.35, 0.53], [2.0, 0.5], [2.26, 0.47]],
      deck: [[-2.3, 0.1], [-2.05, 0.25], [-1.35, 0.37], [-0.6, 0.4], [0.6, 0.41], [1.6, 0.45], [2.26, 0.47]],
      sill: [[-2.3, -0.28], [-1.9, -0.33], [1.8, -0.33], [2.26, -0.2]],
      square: 1
    },
    cabin: {
      z: [-0.72, 1.98], roof: [-0.04, 0.72], taper: 0.74,
      width: [[-0.72, 0.8], [0.0, 0.88], [0.9, 0.84], [1.98, 0.66]],
      height: [[-0.72, 0.0], [-0.25, 0.27], [0.1, 0.39], [0.7, 0.38], [1.3, 0.22], [1.98, 0.0]]
    },
    front: { x: 1.02, z: -1.38, radius: 0.41, width: 0.32 },
    rear: { x: 1.03, z: 1.36, radius: 0.43, width: 0.4 },
    intake: [0.42, 0.78],
    stripe: 0.17,
    tail: { y: 0.32, height: 0.1 },
    exhausts: [{ x: 0.7, y: -0.1, r: 0.08 }, { x: 0.5, y: -0.1, r: 0.08 }],
    wing: { y: 0.42, z: 1.98, span: 2.1 }
  },
  { // VALKYRIE ZERO: long-tailed endurance prototype
    length: [-2.44, 2.3],
    shell: {
      width: [[-2.44, 0.76], [-2.2, 0.92], [-1.44, 1.05], [-0.5, 0.94], [0.4, 0.98], [1.42, 1.08], [2.3, 1.02]],
      shoulder: [[-2.44, -0.1], [-2.1, 0.16], [-1.44, 0.36], [-0.7, 0.2], [0.2, 0.18], [1.36, 0.43], [2.3, 0.3]],
      deck: [[-2.44, -0.12], [-2.0, -0.04], [-1.2, 0.05], [-0.5, 0.14], [0.6, 0.16], [2.3, 0.22]],
      sill: [[-2.44, -0.22], [-2.0, -0.32], [1.7, -0.32], [2.3, -0.14]]
    },
    cabin: {
      z: [-1.18, 1.95], roof: [0.1, 1.7], taper: 0.5,
      width: [[-1.18, 0.4], [-0.4, 0.56], [0.3, 0.5], [1.1, 0.27], [1.95, 0.1]],
      height: [[-1.18, 0.0], [-0.6, 0.3], [-0.05, 0.5], [0.4, 0.48], [1.2, 0.3], [1.95, 0.04]]
    },
    front: { x: 0.92, z: -1.44, radius: 0.38, width: 0.28 },
    rear: { x: 0.93, z: 1.42, radius: 0.41, width: 0.34 },
    intake: [-0.5, 0.3],
    stripe: 0.1,
    tail: { y: 0.2, drop: 0.16, height: 0.06 },
    exhausts: [{ x: 0, y: 0.03, r: 0.15 }],
    wing: { y: 0.42, z: 1.98, span: 2.0 }
  },
  { // KITSUNE DRIFT-R: short, boxy drift coupe
    length: [-2.16, 2.12],
    shell: {
      width: [[-2.16, 0.86], [-1.95, 0.99], [-1.32, 1.12], [-0.5, 0.94], [0.45, 0.96], [1.3, 1.15], [1.9, 1.06], [2.12, 1.0]],
      shoulder: [[-2.16, 0.0], [-1.95, 0.2], [-1.32, 0.38], [-0.5, 0.33], [0.5, 0.37], [1.3, 0.47], [2.12, 0.44]],
      deck: [[-2.16, 0.0], [-1.9, 0.18], [-1.3, 0.3], [-0.6, 0.36], [0.8, 0.38], [2.12, 0.45]],
      sill: [[-2.16, -0.27], [-1.8, -0.32], [1.7, -0.32], [2.12, -0.18]],
      square: 0.75
    },
    cabin: {
      z: [-0.8, 1.66], roof: [-0.1, 0.62], taper: 0.7,
      width: [[-0.8, 0.7], [0.0, 0.78], [0.8, 0.76], [1.66, 0.6]],
      height: [[-0.8, 0.0], [-0.35, 0.28], [0.02, 0.41], [0.55, 0.4], [1.05, 0.24], [1.66, 0.0]]
    },
    front: { x: 0.99, z: -1.32, radius: 0.37, width: 0.29, camber: 0.1 },
    rear: { x: 1.0, z: 1.28, radius: 0.39, width: 0.34, camber: 0.08 },
    intake: [0.45, 0.78],
    stripe: 0,
    tail: { y: 0.3, height: 0.09, split: true },
    exhausts: [{ x: 0.62, y: -0.08, r: 0.11 }],
    wing: { y: 0.42, z: 1.86, span: 1.98 }
  },
  { // SPECTRE PHANTOM: faceted stealth car
    length: [-2.34, 2.24],
    faceted: true,
    shell: {
      width: [[-2.34, 0.3], [-1.75, 0.86], [-1.0, 1.02], [0.2, 1.0], [1.3, 1.12], [2.24, 0.94]],
      shoulder: [[-2.34, -0.14], [-1.4, 0.3], [-0.4, 0.2], [1.3, 0.44], [2.24, 0.28]],
      deck: [[-2.34, -0.12], [-1.4, 0.12], [-0.4, 0.28], [1.3, 0.3], [2.24, 0.3]],
      sill: [[-2.34, -0.2], [-1.8, -0.32], [1.6, -0.32], [2.24, -0.12]],
      square: 0, tuck: 0.16
    },
    cabin: {
      z: [-1.25, 1.6], roof: [-0.2, 0.5], taper: 0.42,
      width: [[-1.25, 0.36], [-0.2, 0.7], [0.5, 0.66], [1.6, 0.3]],
      height: [[-1.25, 0.0], [-0.2, 0.38], [0.5, 0.36], [1.6, 0.0]]
    },
    front: { x: 0.9, z: -1.28, radius: 0.37, width: 0.26 },
    rear: { x: 0.94, z: 1.24, radius: 0.39, width: 0.32 },
    intake: [0.3, 0.72],
    stripe: 0,
    tail: { y: 0.18, drop: -0.1, height: 0.06 },
    exhausts: [{ x: 0.4, y: 0.0, r: 0.12 }],
    wing: { y: 0.3, z: 1.86, span: 1.94 }
  },
  { // JUGGERNAUT 6X6: armoured crawler
    length: [-2.5, 2.46],
    shell: {
      width: [[-2.5, 0.98], [-2.25, 1.12], [-1.68, 1.2], [0.0, 1.2], [1.7, 1.24], [2.46, 1.14]],
      shoulder: [[-2.5, 0.24], [-2.2, 0.46], [-1.6, 0.55], [0.6, 0.6], [2.46, 0.6]],
      deck: [[-2.5, 0.24], [-2.15, 0.48], [-1.4, 0.57], [0.6, 0.62], [2.46, 0.62]],
      sill: [[-2.5, -0.1], [-2.1, -0.24], [2.0, -0.24], [2.46, -0.08]],
      square: 1, tuck: 0.03
    },
    cabin: {
      z: [-1.3, 1.1], roof: [-0.72, 0.8], taper: 0.84,
      width: [[-1.3, 0.92], [0.0, 0.98], [1.1, 0.94]],
      height: [[-1.3, 0.0], [-0.8, 0.32], [-0.5, 0.38], [0.8, 0.36], [1.1, 0.0]]
    },
    front: { x: 1.04, z: -1.68, radius: 0.47, width: 0.36 },
    rear: { x: 1.04, z: 1.68, radius: 0.47, width: 0.38 },
    axles: [0.22],
    stripe: 0,
    tail: { y: 0.42, height: 0.12, split: true },
    exhausts: [{ x: 0.7, y: 0.12, r: 0.14 }],
    wing: { y: 0.66, z: 2.1, span: 2.16 }
  },
  { // SERAPHIM OMEGA: teardrop with a reactor behind the cabin
    length: [-2.46, 2.26],
    shell: {
      width: [[-2.46, 0.4], [-2.1, 0.78], [-1.38, 1.03], [-0.4, 0.86], [0.5, 0.94], [1.36, 1.1], [2.0, 1.0], [2.26, 0.9]],
      shoulder: [[-2.46, -0.12], [-2.0, 0.1], [-1.38, 0.33], [-0.5, 0.16], [0.4, 0.22], [1.32, 0.46], [2.26, 0.33]],
      deck: [[-2.46, -0.1], [-1.9, 0.0], [-1.2, 0.13], [-0.5, 0.22], [0.8, 0.24], [2.26, 0.3]],
      sill: [[-2.46, -0.18], [-2.0, -0.31], [1.6, -0.31], [2.26, -0.08]],
      tuck: 0.12
    },
    cabin: {
      z: [-1.3, 0.95], roof: [0.0, 0.5], taper: 0.55,
      width: [[-1.3, 0.44], [-0.4, 0.68], [0.3, 0.66], [0.95, 0.5]],
      height: [[-1.3, 0.0], [-0.7, 0.29], [-0.15, 0.46], [0.35, 0.42], [0.95, 0.06]]
    },
    front: { x: 0.91, z: -1.38, radius: 0.38, width: 0.27 },
    rear: { x: 0.94, z: 1.36, radius: 0.41, width: 0.35 },
    intake: [0.05, 0.75],
    stripe: 0.09,
    tail: { y: 0.24, drop: 0.2, height: 0.055 },
    exhausts: [{ x: 0, y: 0.08, r: 0.11 }, { x: 0.26, y: 0.03, r: 0.08 }],
    wing: { y: 0.42, z: 1.92, span: 2.02 }
  }
];

/** Wheel centre above the origin: the tyre stands on the road. @param {Wheel} wheel */
export const wheelHeight = (wheel) => wheel.radius - 0.44;

/**
 * How finely a body is divided.
 * @typedef {{ u: number, z: number, arch: number }} Detail
 */
/** @type {Record<'hero'|'rival'|'distant', Detail>} */
export const DETAIL = {
  hero: { u: 16, z: 30, arch: 12 },
  rival: { u: 10, z: 16, arch: 8 },
  distant: { u: 5, z: 6, arch: 3 }
};

/** Merge geometries whether they are indexed or not. @param {THREE.BufferGeometry[]} list */
export function joinGeometries(list) {
  if (list.length === 1) return list[0];
  const flat = list.some((g) => !g.index) ? list.map((g) => (g.index ? g.toNonIndexed() : g)) : list;
  if (flat.some((g) => !g.attributes.uv)) for (const g of flat) g.deleteAttribute('uv');
  return mergeGeometries(flat);
}

/**
 * Everything on a body that does not move, one geometry per kind of surface.
 * @param {BodySpec} spec
 * @param {Detail} detail
 * @returns {Map<string, THREE.BufferGeometry>}  by label: paint, second, glass, carbon, metal, neon, lamp, brake
 */
export function buildBody(spec, detail) {
  /** @type {Map<string, THREE.BufferGeometry[]>} */
  const parts = new Map();
  const add = (/** @type {string} */ label, /** @type {THREE.BufferGeometry} */ geometry) => {
    const list = parts.get(label);
    if (list) list.push(geometry);
    else parts.set(label, [geometry]);
  };
  const box = (/** @type {string} */ label, /** @type {number[]} */ [w, h, d], /** @type {number[]} */ [x, y, z], tilt = 0) => {
    add(label, new THREE.BoxGeometry(w, h, d).rotateX(tilt).translate(x, y, z));
  };

  const [nose, tail] = spec.length;
  const wheels = [spec.front, spec.rear, ...(spec.axles || []).map((z) => ({ ...spec.rear, z }))];
  const arches = spec.openWheels ? [] : wheels.map((w) => ({ z: w.z, y: wheelHeight(w), radius: w.radius + 0.065 }));
  const surface = shellSurface({ ...spec.shell, arches });
  const deck = curve(spec.shell.deck);
  const overWheel = (/** @type {number} */ z) => arches.some((a) => Math.abs(z - a.z) < a.radius);
  const near = detail !== DETAIL.distant;

  // Shell: dark skirt with a neon line, intake behind the door, stripe along the middle
  const stripe = spec.stripe ? 1 - spec.stripe : 2;
  const intake = spec.intake || [9, 9];
  const lampZ = [nose + 0.14, nose + 0.52];
  const us = steps(0, 1, detail.u, [0.07, 0.105, 0.2, 0.46, 0.57, 0.62, ...(spec.stripe ? [stripe] : [])]);
  const zs = steps(nose, tail, detail.z, [...archSteps(arches, detail.arch), ...intake, ...lampZ]);
  for (const [label, g] of skin(surface, us, zs, (u, z) => {
    if (u < 0.2 && !overWheel(z)) return u > 0.07 && u < 0.105 && z > spec.front.z && z < spec.rear.z ? 'neon' : 'carbon';
    if (u < 0.07) return 'carbon'; // lip of the wheel arch
    if (z > intake[0] && z < intake[1] && u < 0.46) return 'carbon';
    if (!spec.openWheels && u > 0.57 && u < 0.62 && z > lampZ[0] && z < lampZ[1]) return 'lamp';
    return u > stripe ? 'second' : 'paint';
  }, spec.faceted)) add(label, g);

  const ends = steps(0, 1, Math.max(8, detail.u - 2));
  const back = endCap(surface, ends, tail, 0.07, 1);
  add('paint', back.rim);
  add('carbon', back.panel);
  const front = endCap(surface, ends, nose, 0.03, -1);
  add('paint', front.rim);
  add('carbon', front.panel);

  // Cabin: dark glass with a painted roof
  if (spec.cabin) {
    const { cabin } = spec;
    const glass = cabinSurface(cabin, (z) => deck(z) - 0.012);
    const cu = steps(0, 1, Math.max(6, detail.u - 4), [0.56, 0.7]);
    const cz = steps(cabin.z[0], cabin.z[1], Math.max(7, Math.round(detail.z * 0.6)), cabin.roof);
    for (const [label, g] of skin(glass, cu, cz, (u, z) => {
      if (z > cabin.roof[0] && z < cabin.roof[1]) return u > 0.7 ? 'carbon' : (u > 0.56 ? 'paint' : 'glass');
      return z > cabin.roof[1] && u > 0.56 && u < 0.7 ? 'paint' : 'glass';
    }, spec.faceted)) add(label, g);
    if (near) {
      // Slats over the engine
      const from = Math.max(cabin.roof[1] + 0.32, 0.8);
      for (let z = from; z < cabin.z[1] - 0.3; z += 0.17) {
        const top = glass(1, z, new THREE.Vector3()).y;
        box('carbon', [curve(cabin.width)(z) * 0.95, 0.02, 0.11], [0, top + 0.012, z], -0.1);
      }
    }
  }

  // Dark tub between the wheels, so nobody can look through the arches
  const tub = Math.min(spec.front.x - spec.front.width / 2, spec.rear.x - spec.rear.width / 2) - 0.03;
  if (!spec.openWheels) box('carbon', [tub * 2, 0.34, tail - nose - 0.5], [0, -0.13, (tail + nose) / 2]);

  buildTail(spec, surface, add, box, near);
  buildNose(spec, surface, add, box, near);

  const out = new Map();
  for (const [label, list] of parts) out.set(label, joinGeometries(list));
  return out;
}

/** The light bar, exhaust surrounds and diffuser: what the player looks at all race. */
function buildTail(spec, surface, add, box, near) {
  const tail = spec.length[1];
  const { y, drop = 0.06, height = 0.075, inset = 0.1, split = false } = spec.tail;
  const half = surface(0.4, tail, new THREE.Vector3()).x - inset;
  /** @type {[number, number][]} */
  const line = [];
  const n = near ? 12 : 4;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * 2 - 1;
    line.push([t * half, y - drop * Math.abs(t) ** 2.5]);
  }
  const thick = near ? height : height * 1.7; // still a line of light from far away
  add('brake', bentBar(line, tail + 0.015, thick, 0.06, (t) => -0.1 * Math.abs(t * 2 - 1) ** 4));
  if (split) add('carbon', bentBar([[-half * 0.24, y], [half * 0.24, y]], tail + 0.02, thick * 1.5, 0.07));
  for (const side of [-1, 1]) {
    // The bar turns down at the ends
    const x = side * half;
    box('brake', [thick * 0.8, 0.17, 0.05], [x, y - drop - 0.075, tail - 0.08]);
  }
  if (!near || spec.exhausts.length === 0) return; // no diffuser on distant and ordinary cars

  const floor = surface(0, tail, new THREE.Vector3());
  const width = Math.max(0.5, floor.x * 0.92);
  box('carbon', [width * 2, 0.05, 0.62], [0, -0.27, tail - 0.18], -0.24);
  const fins = spec.openWheels ? 4 : 7;
  for (let i = 0; i < fins; i++) {
    const x = ((i / (fins - 1)) * 2 - 1) * width * 0.94;
    box('carbon', [0.022, 0.2, 0.56], [x, -0.24, tail - 0.14], -0.16);
  }
  box('dimNeon', [width * 1.7, 0.014, 0.02], [0, -0.17, tail + 0.03]);
}

/** Splitter with a neon edge. */
function buildNose(spec, surface, add, box, near) {
  const nose = spec.length[0];
  if (spec.openWheels) {
    // Formula front wing with end plates
    /** @type {[number, number][]} */
    const line = [[-1.06, -0.2], [-0.5, -0.24], [0, -0.2], [0.5, -0.24], [1.06, -0.2]];
    add('carbon', bentBar(line, nose + 0.1, 0.03, 0.42, (t) => 0.2 * Math.abs(t * 2 - 1)));
    add('neon', bentBar(line.map(([x, y]) => /** @type {[number, number]} */ ([x, y + 0.07])), nose + 0.24, 0.022, 0.05, (t) => 0.2 * Math.abs(t * 2 - 1)));
    for (const side of [-1, 1]) box('second', [0.03, 0.22, 0.5], [side * 1.07, -0.15, nose + 0.3]);
    box('lamp', [0.3, 0.03, 0.05], [0, -0.05, nose + 0.0]);
    for (const wheel of [spec.front, spec.rear]) {
      for (const [y, dz] of [[0.02, -0.16], [0.02, 0.16], [-0.14, 0]]) {
        add('carbon', new THREE.BoxGeometry(wheel.x * 2, 0.035, 0.06).translate(0, y, wheel.z + dz));
      }
    }
    return;
  }
  const half = surface(0.3, nose + 0.35, new THREE.Vector3()).x + 0.05;
  /** @type {[number, number][]} */
  const line = [];
  for (let i = 0; i <= 8; i++) line.push([((i / 8) * 2 - 1) * half, -0.3]);
  const sweep = (/** @type {number} */ t) => 0.42 * Math.abs(t * 2 - 1) ** 3;
  add('carbon', bentBar(line, nose + 0.14, 0.03, 0.34, sweep));
  if (near) add('neon', bentBar(line, nose - 0.03, 0.018, 0.03, sweep));
}
