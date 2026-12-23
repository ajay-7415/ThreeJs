/** An endless run changes circuit while driving: road, city and traffic must follow at once. */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { trackManager } from '../src/entities/track.js';
import { obstacleManager } from '../src/entities/obstacles.js';
import { progressionEngine } from '../src/systems/progression.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';

/** Distance between the drawn middle of the road and the course cars follow, worst case. */
function roadError() {
  const v = new THREE.Vector3();
  let worst = 0;
  for (const chunk of trackManager.chunks) {
    const frame = trackManager.spline.evaluateFrame(chunk.startS);
    v.fromBufferAttribute(chunk.roadGeo.attributes.position, 1).sub(frame.position).addScaledVector(frame.normal, -frame.rampHeight);
    worst = Math.max(worst, v.length());
  }
  return worst;
}

describe('sector change during a run', () => {
  it('redraws the road in view and moves what stands on it', () => {
    trackManager.setSector(0, true);
    obstacleManager.reset();
    obstacleManager.spawningEnabled = true;
    const s = 3500; // 1100 m into the second lap
    for (let at = 0; at <= s; at += 40) trackManager.update(-at, 1 / 60);
    for (let at = s - 200; at <= s; at += 1) obstacleManager.update(1 / 60, -at, 1.6);
    expect(roadError()).toBeLessThan(0.01);

    trackManager.setSector(1);
    obstacleManager.realign();
    expect(roadError()).toBeLessThan(0.01);
    const things = [...obstacleManager.obstacles, ...obstacleManager.collectibles].filter((o) => o.active);
    expect(things.length).toBeGreaterThan(3);
    for (const o of things) expect(Math.abs(o.x - trackManager.getTrackTransform(o.z).x)).toBeLessThan(15);
  });

  it('waits for plain road on both circuits', () => {
    trackManager.setSector(0, true);
    const zones = [CIRCUIT_REGISTRY[0], CIRCUIT_REGISTRY[1]].flatMap((c) => c.featureZones);
    let switched = 0;
    for (let s = 2400; s < 4800; s += 10) {
      trackManager.setSector(0);
      if (!trackManager.trySwitchSector(1, s)) continue;
      switched++;
      const at = s % 2400;
      for (const z of zones) if (z.type === 'split' || z.type === 'ramp' || z.type === 'gap') expect(at < z.startS || at > z.endS).toBe(true);
    }
    expect(switched).toBeGreaterThan(20);
  });

  it('is only announced once it has happened', () => {
    trackManager.setSector(0, true);
    progressionEngine.reset();
    progressionEngine.configureForMode({ rotateCircuits: true, spawnBosses: false });
    progressionEngine.elapsedFlightTime = 181;
    progressionEngine.update(1 / 60, 50, 2400 + 800); // on the skyway
    expect(progressionEngine.currentSector).toBe(1);
    progressionEngine.update(1 / 60, 50, 4800 + 30);
    expect(progressionEngine.currentSector).toBe(2);
    expect(trackManager.currentSectorIndex).toBe(1);
  });
});
