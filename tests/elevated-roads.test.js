import { describe, it, expect } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { CONFIG } from '../src/config/constants.js';
import { trackSpline } from '../src/math/spline3d.js';
import { resolveVehicleBumperImpulse } from '../src/math/obbCollider.js';
import { VehiclePhysics } from '../src/systems/vehiclePhysics.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';
import { TrackFeatureSystem } from '../src/track/trackFeatures.js';

function tick(car, steer = 0) {
  car.savePrevState();
  car.update(CONFIG.PHYSICS.STEP, { steer }, CONFIG.SHIPS[0]);
}

describe('raised roads', () => {
  it.each(CIRCUIT_REGISTRY)('drives every fork and launches from each lip on $name', (circuit) => {
    trackSpline.configureCircuit(circuit.index, null, circuit.featureZones);
    const car = new VehiclePhysics();
    const pos = new Vector3();
    const rot = new Quaternion();
    for (const f of circuit.featureZones) {
      if (f.type === 'split') {
        car.reset(f.startS - 2);
        const features = new TrackFeatureSystem();
        let reward = 0;
        const player = { rechargeBoost(amount) { reward += amount; } };
        let peak = 0;
        while (car.s < f.endS) {
          tick(car);
          features.updatePlayerFeatures(1 / 60, car.prevS, car.s, car.d, car.h, trackSpline, player);
          peak = Math.max(peak, car.h);
        }
        expect(peak).toBeCloseTo(f.upperY, 2);
        expect(car.h).toBe(0);
        expect(car.onSkyway).toBe(false);
        expect(reward).toBe(20);
      } else if (f.type === 'ramp') {
        car.reset(f.endS - 0.4);
        tick(car);
        expect(car.isAirborne).toBe(true);
        expect(car.h).toBeGreaterThan(f.height);
        for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
          car.getInterpolatedTransform(alpha, pos, rot);
          const frame = trackSpline.evaluateFrame(car.prevS + (car.s - car.prevS) * alpha);
          const elevation = pos.sub(frame.position).dot(frame.normal);
          expect(Math.abs(elevation - f.height)).toBeLessThan(0.5);
        }
        for (let i = 0; i < 130; i++) tick(car);
        expect(car.isAirborne).toBe(false);
      }
    }
  });

  it('keeps outside traffic below the skyway even when it steers back to the center', () => {
    trackSpline.configureCircuit(0, null, CIRCUIT_REGISTRY[0].featureZones);
    const car = new VehiclePhysics();
    car.reset(718, 8);
    while (car.s < 870) tick(car, car.d > 1.6 ? -1 : 0);
    expect(Math.abs(car.d)).toBeLessThan(1);
    expect(car.h).toBe(0);
    expect(resolveVehicleBumperImpulse(car, { s: car.s, d: car.d, h: 6.2 })).toBe(false);
  });

  it('lands a jump on the upper deck when descending over it', () => {
    trackSpline.configureCircuit(3, null, CIRCUIT_REGISTRY[3].featureZones);
    const car = new VehiclePhysics();
    car.reset(244);
    for (let i = 0; i < 100; i++) {
      car.savePrevState();
      car.update(1 / 60, { steer: 0, boost: true }, CONFIG.SHIPS[0]);
    }
    expect(car.onSkyway).toBe(true);
    expect(car.h).toBeCloseTo(trackSpline.evaluateFrame(car.s).splitUpperY);
  });
});
