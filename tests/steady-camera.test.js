import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { CameraSystem } from '../src/graphics/camera.js';
import { eventBus, Events } from '../src/core/eventBus.js';
import { CONFIG } from '../src/config/constants.js';
import { GrandPrixGrid } from '../src/ai/grandPrixGrid.js';
import { trackSpline } from '../src/math/spline3d.js';
import { getCircuitByIndex } from '../src/track/circuitRegistry.js';

describe('stable race view', () => {
  it('keeps the car at a fixed distance through variable frame times, impacts, boost and braking', () => {
    const rig = new CameraSystem();
    rig.init(16 / 9);
    rig.setHangarMode(false);
    const car = new Vector3(0, 0.45, 0);
    for (let i = 0; i < 120; i++) {
      const dt = [1 / 30, 1 / 144, 1 / 60][i % 3];
      car.z -= 80 * dt;
      rig.addTrauma(1);
      rig.update(dt, car, i % 2 ? 22 : -22, i % 2 === 0, i % 2 !== 0);
      expect(rig.trauma).toBe(0);
      expect(rig.customRoll).toBe(0);
      expect(rig.camera.fov).toBe(CONFIG.CAMERA.BASE_FOV);
      expect(rig.camera.position.z - car.z).toBeCloseTo(CONFIG.CAMERA.CHASE_OFFSET_Z, 8);
      expect(rig.camera.position.y - car.y).toBeCloseTo(CONFIG.CAMERA.CHASE_OFFSET_Y, 8);
    }
  });

  it.each([[true, 0.1, 0.4], [false, 0.3, 1]])('trails a jump a little and settles after it (steady: %s)', (steady, least, most) => {
    const rig = new CameraSystem();
    rig.init(16 / 9);
    rig.setHangarMode(false);
    rig.reducedMotion = steady;
    const car = new Vector3(0, 0.45, 0);
    const offset = (vy) => {
      rig.update(1 / 60, car, 0, false, false, undefined, vy);
      return rig.camera.position.y - car.y - CONFIG.CAMERA.CHASE_OFFSET_Y;
    };
    offset(0);
    let low = 0;
    let high = 0;
    let biggestStep = 0;
    let last = 0;
    for (let t = 0; t < 1; t += 1 / 60) {
      const o = offset(16 - 32 * t);
      biggestStep = Math.max(biggestStep, Math.abs(o - last));
      last = o;
      low = Math.min(low, o);
      high = Math.max(high, o);
    }
    for (const reach of [-low, high]) {
      expect(reach).toBeGreaterThan(least);
      expect(reach).toBeLessThan(most);
    }
    expect(biggestStep).toBeLessThan(0.13);
    for (let i = 0; i < 60; i++) last = offset(0);
    expect(Math.abs(last)).toBeLessThan(0.01);
  });

  it('keeps the horizon smooth as the look-ahead point crosses a ramp lip', () => {
    trackSpline.configureCircuit(0, null, getCircuitByIndex(0).featureZones);
    const rig = new CameraSystem();
    rig.init(16 / 9);
    rig.setHangarMode(false);
    const car = new Vector3();
    const last = rig.camera.quaternion.clone();
    for (let s = 535; s < 575; s++) {
      trackSpline.trackToWorldSpace(s, 0, 0, car);
      car.y += 0.45;
      rig.update(1 / 60, car);
      if (s > 535) expect(last.angleTo(rig.camera.quaternion)).toBeLessThan(0.005);
      last.copy(rig.camera.quaternion);
    }
  });

  it('does not feed optional impact effects back into camera tracking', () => {
    const rig = new CameraSystem();
    rig.init(16 / 9);
    rig.setHangarMode(false);
    rig.reducedMotion = false;
    const car = new Vector3(0, 0.45, 0);
    rig.update(1 / 60, car);
    const initial = rig.camera.position.clone();
    rig.addTrauma(1);
    rig.update(1 / 60, car);
    expect(rig.trauma).toBeGreaterThan(0);
    rig.trauma = 0;
    rig.update(1 / 60, car);
    expect(rig.camera.position.distanceTo(initial)).toBeLessThan(1e-8);
  });

  it('places the starting pack in distinct slots before the first tick', () => {
    const grid = new GrandPrixGrid();
    grid.reset();
    expect(new Set(grid.rivals.map(r => r.root.position.toArray().join())).size).toBe(11);
  });
});

describe('camera at a gap', () => {
  it('stays up while the car falls, and is with the car again as soon as it is back on the road', () => {
    const camera = new CameraSystem();
    camera.init(16 / 9);
    camera.isHangarMode = false;
    trackSpline.clearCustomTrack();
    const car = new Vector3(0, 0.45, -480);
    for (let i = 0; i < 60; i++) camera.update(1 / 60, car, 0, false, false, 480);
    const y = camera.camera.position.y;
    car.y = -9.55;
    camera.update(1 / 60, car, 0, false, false, 480, -20, 10);
    expect(camera.camera.position.y).toBeCloseTo(y - 4, 0); // follows less than half of the 10 m: the car stays in view
    eventBus.emit(Events.GAP_RESPAWN);
    car.set(0, 0.45, -494);
    camera.update(1 / 60, car, 0, false, false, 494);
    expect(camera.camera.position.distanceTo(car)).toBeLessThan(14);
    expect(camera.camera.position.y).toBeGreaterThan(car.y + 1);
  });
});

describe('camera at the skyway', () => {
  it('goes under the deck with the car, and stays above it when the car is on top', () => {
    trackSpline.configureCircuit(0, null, [{ type: 'split', startS: 720, endS: 1020, upperY: 6.2 }]);
    const rig = new CameraSystem();
    rig.init(16 / 9);
    rig.setHangarMode(false);
    const drive = (s, d, onDeck) => {
      const frame = trackSpline.evaluateFrame(s);
      const car = new Vector3().copy(frame.position).addScaledVector(frame.binormal, d);
      car.y += 0.45 + (onDeck ? frame.splitUpperY : 0);
      rig.update(1 / 60, car);
      const behind = trackSpline.evaluateFrame(s - CONFIG.CAMERA.CHASE_OFFSET_Z);
      return rig.camera.position.y - behind.position.y - behind.splitUpperY; // above the deck
    };
    rig.resetFollow = true;
    for (let s = 760; s < 980; s++) expect(drive(s, 0, true)).toBeGreaterThan(1);
    rig.resetFollow = true;
    drive(790, 7, false);
    let above = 0;
    for (let i = 0; i < 12; i++) above = drive(791 + i, 2, false); // a dodge under the deck
    expect(above).toBeLessThan(-CONFIG.PHYSICS.SKYWAY_THICKNESS);
    expect(rig.camera.position.y).toBeGreaterThan(trackSpline.evaluateFrame(794).position.y + 0.7);
  });
});
