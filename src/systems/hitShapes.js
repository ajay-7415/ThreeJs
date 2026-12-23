// @ts-check
/**
 * CYBERDRIVE 2099 — How far the player's car is from traffic and hazards, by their real shape:
 * a gap that can be seen is a gap that can be driven through, and a car can be jumped over.
 */

import { EntityType } from '../entities/obstacles.js';

/** Half the length and height of the player's car that count for a hit (m). */
const CAR_HALF_LENGTH = 1.7;
const CAR_HALF_HEIGHT = 0.4;

/** Half width, height and length, a little inside the model (m). @type {Record<string, [number, number, number]>} */
const BOXES = {
  [EntityType.RIVAL_CAR]: [0.9, 0.4, 1.7],
  [EntityType.BARRICADE]: [1.95, 0.75, 0.65]
};

/** Laser barrier: a beam turning between two pylons (m). */
const BEAM_HALF_LENGTH = 3.8;
const BEAM_HALF_DEPTH = 0.2;
/** The beam reaches the roof of the car when level, so nobody drives under it. */
const CAR_ROOF = 0.8;
const PYLON_HALF_HEIGHT = 1.6;

/** Distance from a box around the origin, 0 inside. */
function boxDistance(x, y, z, halfX, halfY, halfZ) {
  return Math.hypot(Math.max(0, Math.abs(x) - halfX), Math.max(0, Math.abs(y) - halfY), Math.max(0, Math.abs(z) - halfZ));
}

/** @param {any} barrier @param {number} x @param {number} y @param {number} z @param {number} carHalfWidth */
function barrierDistance(barrier, x, y, z, carHalfWidth) {
  const angle = barrier.beam.rotation.z + barrier.mesh.rotation.z;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const along = Math.max(-BEAM_HALF_LENGTH, Math.min(BEAM_HALF_LENGTH, x * cos + y * sin));
  const depth = BEAM_HALF_DEPTH + CAR_HALF_LENGTH;
  const beam = boxDistance(x - along * cos, y - along * sin, z, carHalfWidth, CAR_ROOF, depth);
  const pylon = boxDistance(Math.abs(x) - BEAM_HALF_LENGTH, y, z, carHalfWidth, PYLON_HALF_HEIGHT + CAR_HALF_HEIGHT, depth);
  return Math.min(beam, pylon);
}

/**
 * Free room between the player's car and an obstacle (m), 0 when they touch.
 * @param {any} obs
 * @param {number} x  the car's position relative to the obstacle
 * @param {number} y
 * @param {number} z
 * @param {number} carHalfWidth
 */
export function clearance(obs, x, y, z, carHalfWidth) {
  if (obs.beam) return barrierDistance(obs, x, y, z, carHalfWidth);
  const box = BOXES[obs.type];
  if (!box) return Math.max(0, Math.hypot(x, y, z) - obs.radius - carHalfWidth); // drones are round
  return boxDistance(x, y, z, box[0] + carHalfWidth, box[1] + CAR_HALF_HEIGHT, box[2] + CAR_HALF_LENGTH);
}
