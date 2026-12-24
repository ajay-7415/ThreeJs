// @ts-check
/**
 * CYBERDRIVE 2099 — How far a jump carries the car.
 * Shared by the HUD warning and the track validator. Pure logic: no DOM, no Three.js.
 */

import { CONFIG } from '../config/constants.js';

/** Share of the speed above cruising that still counts over one second without boost. */
const COASTING_SHARE = 0.46;

/** Distance (m) a jump covers at least, even if the boost runs out in the air. @param {number} speed */
export function jumpReach(speed) {
  const { BASE_SPEED, JUMP_VELOCITY, GRAVITY } = CONFIG.PHYSICS;
  const mean = speed > BASE_SPEED ? BASE_SPEED + (speed - BASE_SPEED) * COASTING_SHARE : speed;
  return mean * 0.92 * (2 * JUMP_VELOCITY / GRAVITY); // a little in reserve
}
