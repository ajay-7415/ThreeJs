import { describe, it, expect } from 'vitest';
import { SplineRibbonBuilder } from '../src/track/splineRibbonBuilder.js';
import { MeshBasicMaterial, Quaternion, Vector3 } from 'three';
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

  it('draws only raised segments and matches the banked deck at each edge', () => {
    trackSpline.configureCircuit(0, null, CIRCUIT_REGISTRY[0].featureZones);
    const builder = new SplineRibbonBuilder(10);
    const mat = new MeshBasicMaterial();
    const chunk = builder.createDeformableChunk({ roadMat: mat, railMat: mat, archMat: mat }, 0);
    builder.deformChunk(chunk, 700, trackSpline);
    expect(chunk.splitGeo.drawRange).toEqual({ start: 4 * 6, count: 6 * 6 });
    builder.deformChunk(chunk, 850, trackSpline);
    expect(chunk.splitGeo.drawRange).toEqual({ start: 0, count: 10 * 6 });
    const pos = new Vector3();
    const edge = new Vector3();
    for (const side of [-1, 1]) {
      const h = trackSpline.evaluateFrame(875).splitUpperY;
      trackSpline.trackToWorldSpace(875, side * CONFIG.PHYSICS.SKYWAY_HALF_WIDTH, h, pos);
      edge.fromBufferAttribute(chunk.splitGeo.attributes.position, side === -1 ? 10 : 11);
      expect(edge.distanceTo(pos)).toBeLessThan(0.0001);
    }
    builder.deformChunk(chunk, 1050, trackSpline);
    expect(chunk.splitMesh.visible).toBe(false);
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

  it.each([CONFIG.PHYSICS.BASE_SPEED, CONFIG.PHYSICS.MAX_SPEED])('never lets a car on the lower road touch the slab at %i m/s', (speed) => {
    const { SKYWAY_THICKNESS, CAR_HEIGHT, SKYWAY_HALF_WIDTH, MAX_SPEED } = CONFIG.PHYSICS;
    for (const circuit of CIRCUIT_REGISTRY) {
      trackSpline.configureCircuit(circuit.index, null, circuit.featureZones);
      const split = circuit.featureZones.find((f) => f.type === 'split');
      if (!split) continue;
      for (const steer of [-1, 0]) {
        const car = new VehiclePhysics();
        car.reset(split.startS - 2, 8);
        car.forwardVelocity = speed;
        let under = 0;
        while (car.s < split.endS) {
          car.savePrevState();
          const wanted = Math.abs(car.d) > 1 ? steer * Math.sign(car.d) : 0;
          car.update(CONFIG.PHYSICS.STEP, { steer: wanted, boost: speed === MAX_SPEED }, CONFIG.SHIPS[0]);
          expect(car.onSkyway).toBe(false);
          if (Math.abs(car.d) < SKYWAY_HALF_WIDTH) {
            under++;
            const deck = trackSpline.evaluateFrame(car.s).splitUpperY;
            expect(deck - SKYWAY_THICKNESS - car.h).toBeGreaterThan(CAR_HEIGHT - 0.35);
          }
        }
        if (steer) expect(under).toBeGreaterThan(10);
      }
    }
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
