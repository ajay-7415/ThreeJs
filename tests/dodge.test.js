import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { VehiclePhysics } from '../src/systems/vehiclePhysics.js';
import { trackSpline } from '../src/math/spline3d.js';
import { CONFIG } from '../src/config/constants.js';
import { withMutedEvents } from '../shared/simCore.js';

const STEP = CONFIG.PHYSICS.STEP;
const SHIP = CONFIG.SHIPS[0];

/** Drive `seconds`; `input(i)` gives the inputs of step i. */
function drive(p, seconds, input) {
  withMutedEvents(() => {
    for (let i = 0; i < Math.round(seconds / STEP); i++) {
      p.savePrevState();
      p.update(STEP, { steer: 0, boost: false, brake: false, ...input(i) }, SHIP);
    }
  });
}

describe('dodge', () => {
  let p;
  beforeEach(() => {
    trackSpline.clearCustomTrack();
    trackSpline.configureCircuit(0, null, [{ type: 'split', startS: 720, endS: 1020, upperY: 6.2 }]);
    p = new VehiclePhysics();
    p.reset(130, 0);
  });

  it('moves the car in the very step that sees the press', () => {
    drive(p, STEP, () => ({ steer: 1, dodge: true }));
    expect(p.isDodging).toBe(true);
    expect(p.lateralVelocity).toBe(CONFIG.PHYSICS.DODGE_SPEED);
    expect(p.d).toBeGreaterThan(0.6);
  });

  it('crosses a car and a half in 0.4 s, much more than steering does', () => {
    drive(p, 0.4, (i) => ({ steer: i < 3 ? -1 : 0, dodge: i < 3 }));
    expect(p.d).toBeLessThan(-7);
    expect(p.d).toBeGreaterThan(-9.4);
    const steered = new VehiclePhysics();
    steered.reset(130, 0);
    drive(steered, 0.4, (i) => ({ steer: i < 3 ? -1 : 0 }));
    expect(steered.d).toBeGreaterThan(-2);
  });

  it('goes towards the middle of the road when not steering', () => {
    for (const start of [8, -8]) {
      p.reset(130, start);
      drive(p, 0.4, (i) => ({ dodge: i === 0 }));
      expect(Math.abs(p.d)).toBeLessThan(2);
    }
  });

  it('dodges once per press and not again before the cooldown ends', () => {
    let dodges = 0;
    let was = false;
    const count = (held) => (i) => {
      if (p.isDodging && !was) dodges++;
      was = p.isDodging;
      return { dodge: held(i) };
    };
    drive(p, 3, count(() => true)); // held down
    expect(dodges).toBe(1);
    drive(p, 2, count((i) => i % 6 < 3)); // hammered
    expect(dodges).toBeLessThanOrEqual(1 + Math.ceil(2 / CONFIG.PHYSICS.DODGE_COOLDOWN));
    expect(dodges).toBeGreaterThanOrEqual(3);
  });

  it('remembers a press made just before the cooldown ends', () => {
    drive(p, CONFIG.PHYSICS.DODGE_COOLDOWN - 0.05, (i) => ({ dodge: i === 0 }));
    expect(p.dodgeCooldown).toBeGreaterThan(0);
    drive(p, 0.1, (i) => ({ dodge: i === 0 }));
    expect(p.isDodging).toBe(true);
  });

  it('slides along the guardrail instead of bouncing off it, at top speed too', () => {
    p.reset(130, 12);
    p.forwardVelocity = CONFIG.PHYSICS.MAX_SPEED;
    let min = Infinity;
    drive(p, 0.4, (i) => {
      min = Math.min(min, p.d);
      return { steer: 1, dodge: i === 0, boost: true };
    });
    expect(min).toBeGreaterThanOrEqual(12);
    expect(p.d).toBeLessThan(CONFIG.PHYSICS.MAX_LANE_X + 2);
  });

  it('leans hard without pushing the low wheels through the road', () => {
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const wheel = new THREE.Vector3();
    let lean = 0;
    let lowest = Infinity;
    for (let i = 0; i < 40; i++) {
      drive(p, STEP, () => ({ steer: 1, dodge: i === 0 }));
      p.getInterpolatedTransform(0.5, pos, quat);
      const s = (p.prevS + p.s) / 2;
      const road = trackSpline.evaluateFrame(s);
      for (const side of [-1, 1]) {
        wheel.set(side * 0.95, 0, 0).applyQuaternion(quat).add(pos).sub(road.position);
        lowest = Math.min(lowest, wheel.dot(road.normal));
      }
      lean = Math.max(lean, Math.abs(p.roll - road.roll));
    }
    expect(lean).toBeGreaterThan(0.3);
    expect(lowest).toBeGreaterThan(-0.03);
  });

  it('cannot throw the car off the skyway deck', () => {
    p.reset(860, 0);
    expect(p.onSkyway).toBe(true);
    drive(p, 0.6, (i) => ({ steer: 1, dodge: i === 0 }));
    expect(p.onSkyway).toBe(true);
    expect(Math.abs(p.d)).toBeLessThan(CONFIG.PHYSICS.SKYWAY_HALF_WIDTH);
  });
});
