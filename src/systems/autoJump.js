// @ts-check
/**
 * CYBERDRIVE 2099 — Presses jump for the player at the edge of a gap.
 * It is an input like any other, so recorded races contain it and replay the same way.
 */

import { trackSpline } from '../math/spline3d.js';
import { jumpReach } from './jumpReach.js';

/** Seconds before the edge: longer than the longest frame, so that no gap is missed. */
const LEAD_S = 0.12;

/**
 * Whether to jump now: a gap begins right ahead and the car is fast enough to clear it.
 * @param {import('./vehiclePhysics.js').VehiclePhysics} car
 */
export function shouldAutoJump(car) {
  if (car.isAirborne || car.isFalling) return false;
  const zone = trackSpline.featureAhead('gap', car.s, car.forwardVelocity * LEAD_S);
  if (!zone) return false;
  const L = trackSpline.lapLength;
  const ahead = (((zone.startS - car.s) % L) + L) % L;
  return ahead + zone.endS - zone.startS < jumpReach(car.forwardVelocity);
}
