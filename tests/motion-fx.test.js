import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { particleSystem, BurstColor } from '../src/entities/particles.js';
import { MotionFx } from '../src/entities/motionFx.js';
import { eventBus, Events } from '../src/core/eventBus.js';
import { trackSpline } from '../src/math/spline3d.js';

function fakeCar() {
  return {
    renderPosition: new THREE.Vector3(0, 1, 0),
    meshGroup: new THREE.Group(),
    engineColor: new THREE.Color(0x00ffff),
    renderS: 0,
    physics: { isDodging: false, dodgeDir: 0, isAirborne: false, d: 0, h: 0, rampHeight: 0 }
  };
}

const alive = () => particleSystem.expLife.reduce((n, life) => n + (life > 0 ? 1 : 0), 0);
const settle = () => {
  for (let i = 0; i < 120; i++) particleSystem.update(1 / 60, 0, false);
};

describe('particle bursts', () => {
  it('scale with the quality tier, fade out and are not drawn when none is alive', () => {
    settle();
    expect(particleSystem.expPoints.visible).toBe(false);
    particleSystem.setQuality(0.3);
    particleSystem.burst(0, 1, 0, 0, 2, 0, 3, BurstColor.DUST, 0.5, 5, 20);
    expect(alive()).toBe(6);
    particleSystem.setQuality(1);
    particleSystem.burst(0, 1, 0, 0, 2, 0, 3, BurstColor.DUST, 0.5, 5, 20);
    expect(alive()).toBe(26);

    particleSystem.update(1 / 60, 0, false);
    expect(particleSystem.expPoints.visible).toBe(true);
    const i = particleSystem.expLife.findIndex((life) => life > 0) * 3;
    const before = particleSystem.expColor[i];
    particleSystem.update(1 / 60, 0, false);
    expect(particleSystem.expColor[i]).toBeLessThan(before);
    settle();
    expect(alive()).toBe(0);
    expect(particleSystem.expPoints.visible).toBe(false);
  });

  it('never grow past the pool', () => {
    const buffer = particleSystem.expPos;
    particleSystem.burst(0, 1, 0, 0, 2, 0, 3, BurstColor.SPARK, 0.5, 5, 5000);
    expect(alive()).toBe(particleSystem.expCount);
    expect(particleSystem.expPos).toBe(buffer);
    settle();
  });
});

describe('dodge trail', () => {
  /** Particles left by one 0.15 s dodge at a frame rate. */
  function trail(fps) {
    settle();
    const fx = new MotionFx();
    const car = fakeCar();
    fx.reset(car.renderPosition);
    car.physics.isDodging = true;
    car.physics.dodgeDir = 1;
    for (let t = 0; t < 0.15; t += 1 / fps) {
      car.renderPosition.z -= 100 / fps;
      fx.update(1 / fps, car);
    }
    return alive();
  }

  it('is as dense at a low frame rate as at a high one', () => {
    particleSystem.setQuality(1);
    const slow = trail(30);
    const fast = trail(144);
    expect(slow).toBeGreaterThan(25);
    expect(Math.abs(slow - fast)).toBeLessThan(12);
    particleSystem.setQuality(0);
    expect(trail(60)).toBe(0);
    particleSystem.setQuality(1);
  });

  it('leaves nothing while the car just drives', () => {
    settle();
    const fx = new MotionFx();
    const car = fakeCar();
    for (let i = 0; i < 30; i++) fx.update(1 / 60, car);
    expect(alive()).toBe(0);
  });
});

describe('jump effects', () => {
  it('kick up dust on landing, and sparks when it is hard', () => {
    const fx = new MotionFx();
    const car = fakeCar();
    const count = (impact) => {
      settle();
      eventBus.emit(Events.AIRBORNE_LANDING, impact);
      fx.update(1 / 60, car);
      return alive();
    };
    const soft = count(6);
    expect(soft).toBeGreaterThan(0);
    expect(count(16)).toBeGreaterThan(soft);
    settle();
  });

  it('put a ring on the surface below the car, only while it is in the air', () => {
    trackSpline.configureCircuit(0, null, [{ type: 'split', startS: 720, endS: 1020, upperY: 6.2 }]);
    const fx = new MotionFx();
    const car = fakeCar();
    fx.update(1 / 60, car);
    expect(fx.ring.visible).toBe(false);

    Object.assign(car.physics, { isAirborne: true, h: 3 });
    const surfaceAt = (s, h) => {
      car.renderS = s;
      car.physics.h = h;
      fx.update(1 / 60, car);
      const road = trackSpline.evaluateFrame(s);
      return fx.ring.position.clone().sub(road.position).dot(road.normal);
    };
    expect(surfaceAt(300, 3)).toBeCloseTo(0.08, 3);
    expect(fx.ring.visible).toBe(true);
    expect(surfaceAt(870, 9)).toBeCloseTo(6.28, 3); // over the deck
    expect(surfaceAt(870, 3)).toBeCloseTo(0.08, 3); // under it
  });
});
