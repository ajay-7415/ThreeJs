// @ts-check
/**
 * CYBERDRIVE 2099 — The civilian cars on the road: tall and upright, with two separate upright
 * tail lights, so they are not taken for the low racing cars with their single light bar.
 */

import * as THREE from 'three';
import { SURF, paintGeometry } from './carSurface.js';
import { buildBody, joinGeometries, wheelHeight } from './carBodies.js';

/** @type {import('./carBodies.js').BodySpec} */
const TRAFFIC_BODY = {
  length: [-1.98, 1.96],
  shell: {
    width: [[-1.98, 0.76], [-1.7, 0.9], [0, 0.94], [1.6, 0.94], [1.96, 0.88]],
    shoulder: [[-1.98, 0.02], [-1.7, 0.22], [-0.9, 0.34], [1.96, 0.44]],
    deck: [[-1.98, 0.04], [-1.6, 0.26], [-0.8, 0.38], [1.96, 0.46]],
    sill: [[-1.98, -0.2], [-1.7, -0.27], [1.7, -0.27], [1.96, -0.2]],
    square: 0.9,
    tuck: 0.04
  },
  cabin: {
    z: [-1.05, 1.9], roof: [-0.25, 1.35], taper: 0.78,
    width: [[-1.05, 0.72], [0, 0.84], [1.9, 0.78]],
    height: [[-1.05, 0], [-0.3, 0.42], [0.2, 0.5], [1.3, 0.46], [1.9, 0]]
  },
  front: { x: 0.8, z: -1.22, radius: 0.35, width: 0.24 },
  rear: { x: 0.8, z: 1.2, radius: 0.35, width: 0.24 },
  tail: { y: 0.3, height: 0.04, inset: 0.12 },
  exhausts: [],
  wing: { y: 0, z: 0, span: 0 }
};

const LAMP_RED = new THREE.Color(1.3, 0, 0.06);
const HEADLIGHT = new THREE.Color(0xe8fbff);
const CARBON = new THREE.Color(0x0d1119);
const GLASS = new THREE.Color(0x03050a);
const RUBBER = new THREE.Color(0x07080b);

/**
 * A traffic car as a single geometry for the car surface material.
 * @param {number} paint
 */
export function createTrafficGeometry(paint) {
  const lacquer = new THREE.Color(paint).multiplyScalar(0.5);
  /** @type {Record<string, [THREE.Color, import('./carSurface.js').Surf]>} */
  const looks = {
    paint: [lacquer, SURF.paint],
    second: [lacquer, SURF.paint],
    glass: [GLASS, SURF.glass],
    carbon: [CARBON, SURF.carbon],
    neon: [new THREE.Color(paint), [0, 0, 0.6, 0]],
    dimNeon: [new THREE.Color(paint), [0, 0, 0.4, 0]],
    lamp: [HEADLIGHT, SURF.lamp],
    brake: [LAMP_RED, SURF.brake]
  };
  /** @type {THREE.BufferGeometry[]} */
  const pieces = [];
  const add = (/** @type {THREE.BufferGeometry} */ geometry, /** @type {[THREE.Color, import('./carSurface.js').Surf]} */ [color, surf]) => {
    pieces.push(paintGeometry(geometry.index ? geometry.toNonIndexed() : geometry, color, surf));
  };
  for (const [surface, geometry] of buildBody(TRAFFIC_BODY, { u: 8, z: 9, arch: 6 })) add(geometry, looks[surface]);
  for (const side of [-1, 1]) {
    add(new THREE.BoxGeometry(0.15, 0.36, 0.06).translate(side * 0.72, 0.18, 1.97), looks.brake);
    for (const wheel of [TRAFFIC_BODY.front, TRAFFIC_BODY.rear]) {
      add(new THREE.CylinderGeometry(wheel.radius, wheel.radius, wheel.width, 10).rotateZ(Math.PI / 2)
        .translate(side * wheel.x, wheelHeight(wheel), wheel.z), [RUBBER, SURF.rubber]);
    }
  }
  const merged = joinGeometries(pieces);
  for (const piece of pieces) piece.dispose();
  return merged;
}
