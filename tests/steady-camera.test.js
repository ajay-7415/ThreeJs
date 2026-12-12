import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { CameraSystem } from '../src/graphics/camera.js';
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
