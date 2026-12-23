/** Gaps in the road: always clearable, never skimmable, and a miss costs a fall and a respawn. */
import { describe, it, expect, beforeEach } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { VehiclePhysics } from '../src/systems/vehiclePhysics.js';
import { PlayerVessel } from '../src/entities/player.js';
import { trackSpline } from '../src/math/spline3d.js';
import { CONFIG } from '../src/config/constants.js';
import { eventBus, Events } from '../src/core/eventBus.js';

const P = CONFIG.PHYSICS;
const STEP = P.STEP;
const GAP = { type: 'gap', startS: 465, endS: 486 };
const count = { fall: 0, respawn: 0 };
eventBus.on(Events.GAP_FALL, () => { count.fall++; });
eventBus.on(Events.GAP_RESPAWN, () => { count.respawn++; });

let car;
function tick(input = {}) {
  car.savePrevState();
  car.update(STEP, { steer: 0, ...input }, CONFIG.SHIPS[0]);
}
/** Start `before` metres ahead of the gap at a fixed speed. */
function approach(speed, before = 30, lap = 0) {
  car = new VehiclePhysics();
  car.reset(GAP.startS + lap * trackSpline.lapLength - before);
  car.forwardVelocity = speed;
  count.fall = count.respawn = 0;
}
const holdSpeed = (speed) => { if (car.forwardVelocity > 0 && !count.respawn) car.forwardVelocity = speed; };

beforeEach(() => {
  trackSpline.clearCustomTrack();
  trackSpline.configureCircuit(0, null, [GAP]);
});

describe('gaps in the road', () => {
  it.each([28, 52, 90, 118, 148])('are cleared by a jump at %i m/s, early, in time or a little late', (speed) => {
    // where the press happens, as time from the edge: 0.12 s after it is too late
    const slack = 1 - (GAP.endS - GAP.startS + 1) / speed; // seconds a jump lasts longer than needed
    for (const lead of [Math.min(0.5, slack) * 0.9, 0.05, 0.001, -0.06]) {
      if (lead < 0 && slack < 0.1) continue;
      approach(speed);
      let pressed = false;
      while (car.s < GAP.endS + 5) {
        holdSpeed(speed);
        const press = !pressed && car.s >= GAP.startS - lead * speed;
        pressed ||= press;
        tick({ jump: press });
      }
      expect(count.fall, `lead ${lead}`).toBe(0);
      expect(car.h).toBeGreaterThanOrEqual(0);
    }
  });

  it.each([52, 118, 148, 170])('swallow a car that does not jump at %i m/s, and put it back behind them', (speed) => {
    approach(speed);
    let deepest = 0;
    let steps = 0;
    while (!count.respawn) {
      holdSpeed(speed);
      tick();
      deepest = Math.min(deepest, car.h);
      if (count.fall && !count.respawn) {
        expect(car.s).toBeLessThan(GAP.endS); // the far side is solid
        steps++;
      }
    }
    expect(count.fall).toBe(1);
    expect(deepest).toBeLessThan(-P.FALL_DEPTH + 1);
    expect(steps * STEP).toBeLessThan(1);
    expect(car.s).toBeCloseTo(GAP.endS + P.RESPAWN_AHEAD, 5);
    expect(car.h).toBe(0);
    expect(car.isAirborne).toBe(false);
    expect(car.isFalling).toBe(false);

    // drawn there at once, not on the way from the bottom of the gap
    const pos = new Vector3();
    const at = trackSpline.evaluateFrame(car.s).position.clone();
    for (const alpha of [0, 0.5, 1]) {
      car.getInterpolatedTransform(alpha, pos, new Quaternion());
      expect(pos.distanceTo(at)).toBeLessThan(0.2);
    }
    for (let i = 0; i < 180; i++) {
      tick();
      expect(car.h).toBe(0);
    }
    expect(car.forwardVelocity).toBeGreaterThan(45);
  });

  it('works the same on later laps', () => {
    approach(100, 30, 2);
    while (!count.respawn) tick();
    expect(car.s).toBeCloseTo(GAP.endS + 2 * trackSpline.lapLength + P.RESPAWN_AHEAD, 5);
  });

  it('does not accept a second jump from thin air', () => {
    approach(60);
    while (car.s < GAP.startS + P.LATE_JUMP * 60 + 2) tick();
    tick({ jump: true });
    while (!count.fall && car.s < GAP.endS + 5) tick();
    expect(count.fall).toBe(1);
  });

  it('protects the car from damage while it falls and shortly after', () => {
    const vessel = new PlayerVessel();
    vessel.shield = 100;
    vessel.physics.isFalling = true;
    expect(vessel.takeDamage(30)).toBe(false);
    vessel.physics.isFalling = false;
    vessel.physics.respawnProtection = P.RESPAWN_PROTECTION;
    expect(vessel.takeDamage(30)).toBe(false);
    for (let t = 0; t < P.RESPAWN_PROTECTION + STEP; t += STEP) vessel.physics.update(STEP, { steer: 0 }, CONFIG.SHIPS[0]);
    expect(vessel.physics.respawnProtection).toBe(0);
    vessel.takeDamage(30);
    expect(vessel.shield).toBeLessThan(100);
  });
});

describe('solid road', () => {
  it('never lets a car through, whatever it does at any speed', () => {
    // a small repeatable random generator
    let seed = 7;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    trackSpline.configureCircuit(0, null, [
      { type: 'ramp', startS: 200, endS: 260, height: 7 }, { type: 'split', startS: 520, endS: 820, upperY: 7 },
      { type: 'split', startS: 900, endS: 1200, upperY: 6 }, { type: 'ramp', startS: 1300, endS: 1360, height: 5 }
    ]);
    count.fall = 0;
    for (let run = 0; run < 60; run++) {
      car = new VehiclePhysics();
      car.reset(150, (random() - 0.5) * 20);
      const speed = 40 + random() * 130;
      let steer = 0;
      while (car.s < 1500) {
        car.forwardVelocity = speed;
        if (random() < 0.08) steer = Math.round(random() * 2 - 1);
        const before = car.onSkyway;
        tick({ steer, jump: random() < 0.05, dodge: random() < 0.05 });
        expect(car.h).toBeGreaterThanOrEqual(-1e-9);
        const frame = trackSpline.evaluateFrame(car.s);
        // on the deck it stays on the deck, until the car jumps or the deck ends
        if (before && !car.isAirborne && frame.splitFactor > 0) expect(car.h).toBeCloseTo(frame.splitUpperY, 6);
      }
    }
    expect(count.fall).toBe(0);
  });
});
