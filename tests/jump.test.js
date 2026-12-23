import { describe, it, expect, beforeEach } from 'vitest';
import { VehiclePhysics } from '../src/systems/vehiclePhysics.js';
import { trackSpline } from '../src/math/spline3d.js';
import { CONFIG } from '../src/config/constants.js';
import { withMutedEvents } from '../shared/simCore.js';

const P = CONFIG.PHYSICS;
const STEP = P.STEP;
const SHIP = CONFIG.SHIPS[0];
const RAMP = { type: 'ramp', startS: 520, endS: 575, height: 4.8, mega: false };
const DECK = { type: 'split', startS: 720, endS: 1020, upperY: 6.2 };

let car;
/** Run until `done()` or `limit` seconds; `input(i)` gives the inputs. @returns {number} steps */
function drive(limit, input = () => ({}), done = () => false) {
  let i = 0;
  withMutedEvents(() => {
    for (; i < limit / STEP && !done(); i++) {
      car.savePrevState();
      car.update(STEP, { steer: 0, boost: false, brake: false, ...input(i) }, SHIP);
    }
  });
  return i;
}
const press = (i) => ({ jump: i === 0 });

beforeEach(() => {
  trackSpline.clearCustomTrack();
  trackSpline.configureCircuit(0, null, [RAMP, DECK]);
  car = new VehiclePhysics();
});

describe('jump', () => {
  it('leaves the ground in the step that sees the press and always flies the same arc', () => {
    const flights = [P.BASE_SPEED * 0.6, P.BASE_SPEED, P.MAX_SPEED].map((speed) => {
      car.reset(130);
      car.forwardVelocity = speed;
      let apex = 0;
      drive(STEP, press);
      expect(car.isAirborne).toBe(true);
      expect(car.h).toBeGreaterThan(0);
      const steps = 1 + drive(3, () => {
        apex = Math.max(apex, car.h);
        return {};
      }, () => !car.isAirborne);
      expect(car.h).toBe(0);
      return { steps, apex: apex.toFixed(6) };
    });
    expect(flights[0].steps * STEP).toBeCloseTo((2 * P.JUMP_VELOCITY) / P.GRAVITY, 1);
    expect(flights[1]).toEqual(flights[0]);
    expect(flights[2]).toEqual(flights[0]);
  });

  it('jumps once per press, however long the key is held', () => {
    car.reset(130);
    drive(3, () => ({ jump: true }));
    expect(car.isAirborne).toBe(false);
  });

  it('remembers a press made just before landing, but not one made much earlier', () => {
    const pressAt = (secondsBeforeLanding) => {
      car.reset(130);
      const flight = (2 * P.JUMP_VELOCITY) / P.GRAVITY;
      drive(flight - secondsBeforeLanding, press);
      drive(secondsBeforeLanding + 0.1, press);
      return car.isAirborne;
    };
    expect(pressAt(0.08)).toBe(true);
    expect(pressAt(0.4)).toBe(false);
  });

  it('compresses the suspension on landing', () => {
    car.reset(130);
    drive(STEP, press);
    drive(3, undefined, () => !car.isAirborne);
    expect(car.suspensionCompression[0]).toBeGreaterThan(0.2);
  });

  it('adds the climb of a ramp and keeps its height when it passes the lip in the air', () => {
    car.reset(565);
    let previous = null;
    let worst = 0;
    drive(1.2, press, () => {
      const elevation = car.h + car.rampHeight;
      if (previous !== null) worst = Math.max(worst, Math.abs(elevation - previous));
      previous = elevation;
      return false;
    });
    expect(worst).toBeLessThan((P.JUMP_MAX_VELOCITY + 1) * STEP * 1.3);
  });

  it('gives no barrel roll, so hopping cannot farm its reward', () => {
    car.reset(130);
    drive(0.6, (i) => ({ jump: i === 0, steer: i % 10 < 5 ? 1 : 0 }));
    expect(car.isBarrelRolling).toBe(false);
    expect(car.pendingBoostAward).toBe(0);
  });
});

describe('jumping around the skyway', () => {
  it.each([P.BASE_SPEED, P.MAX_SPEED])('lands back on the deck at %i m/s, wherever the jump starts', (speed) => {
    for (let s = 760; s < 1020 - speed * 1.3; s += 7) {
      car.reset(s);
      expect(car.onSkyway).toBe(true);
      car.forwardVelocity = speed;
      drive(STEP, press);
      drive(3, () => {
        const deck = trackSpline.evaluateFrame(car.s).splitUpperY;
        expect(car.h).toBeGreaterThanOrEqual(deck - 1e-6);
        return {};
      }, () => !car.isAirborne);
      expect(car.onSkyway).toBe(true);
    }
  });

  it('bumps the underside instead of passing through it', () => {
    car.reset(850, 9);
    drive(0.45, () => ({ steer: -1 }));
    expect(Math.abs(car.d)).toBeLessThan(P.SKYWAY_HALF_WIDTH);
    expect(car.h).toBe(0);
    let top = -Infinity;
    drive(1.1, (i) => {
      top = Math.max(top, car.h - trackSpline.evaluateFrame(car.s).splitUpperY);
      return press(i);
    }, () => car.s > 1000);
    expect(top).toBeLessThan(0);
    expect(car.onSkyway).toBe(false);
  });
});
