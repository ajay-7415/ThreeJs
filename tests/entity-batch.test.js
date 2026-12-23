/** Traffic, hazards and pickups are drawn with one instanced mesh per model. */
import { describe, it, expect, afterEach } from 'vitest';
import * as THREE from 'three';
import { obstacleManager, EntityType } from '../src/entities/obstacles.js';
import { mergeParts } from '../src/entities/entityBatch.js';
import { trackSpline } from '../src/math/spline3d.js';

const drawn = () => obstacleManager.batch.models.filter((m) => m.mesh.visible);
const instances = () => drawn().reduce((n, m) => n + m.mesh.count, 0);
const matrixOf = (object) => {
  for (const { mesh, objects } of drawn()) {
    const index = objects.filter((o) => o.visible && (!o.parent || o.parent.visible)).indexOf(object);
    if (index < 0) continue;
    const m = new THREE.Matrix4();
    mesh.getMatrixAt(index, m);
    return m;
  }
  return null;
};

afterEach(() => obstacleManager.reset());

describe('entity batch', () => {
  it('draws a road full of traffic in a handful of calls, everything where the game has it', () => {
    trackSpline.configureCircuit(0, null, []);
    obstacleManager.reset();
    for (let i = 0; i < 60; i++) obstacleManager.update(1 / 60, -200 - i, 1.6);
    obstacleManager.interpolate(1);

    const active = [...obstacleManager.obstacles, ...obstacleManager.collectibles].filter((o) => o.active);
    const beams = active.filter((o) => o.beam).length;
    expect(active.length).toBeGreaterThan(15);
    expect(instances()).toBe(active.length + beams);
    expect(drawn().length).toBeLessThanOrEqual(11);
    for (const o of active) {
      const at = new THREE.Vector3().setFromMatrixPosition(matrixOf(o.mesh));
      expect(at.distanceTo(o.mesh.position)).toBeLessThan(1e-3);
    }
  });

  it('turns the beam of a laser barrier between its standing pylons', () => {
    const barrier = obstacleManager.obstacles.find((o) => o.type === EntityType.LASER_BARRIER);
    Object.assign(barrier, { active: true, x: 1, y: 2, z: -300, prevX: 1, prevY: 2, prevZ: -300 });
    barrier.mesh.rotation.set(0, 0, 0);
    barrier.mesh.visible = true;
    barrier.beam.rotation.z = Math.PI / 2;
    obstacleManager.interpolate(1);
    const tip = (object) => new THREE.Vector3(4, 0, 0).applyMatrix4(matrixOf(object));
    expect(tip(barrier.beam).distanceTo(new THREE.Vector3(1, 6, -300))).toBeLessThan(1e-3);
    expect(tip(barrier.mesh).distanceTo(new THREE.Vector3(5, 2, -300))).toBeLessThan(1e-3);
    barrier.beam.rotation.z = 0;
  });

  it('draws nothing after a reset', () => {
    obstacleManager.spawnLaser(0, 1, 0, 3);
    obstacleManager.interpolate(1);
    expect(instances()).toBe(3);
    obstacleManager.reset();
    expect(instances()).toBe(0);
  });

  it('gives merged parts their own place, colour and glow', () => {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const g = mergeParts([{ geometry: box, color: 0xff0000 }, { geometry: box, color: 0x0000ff, glow: 1, at: [5, 0, 0] }]);
    const last = g.attributes.position.count - 1;
    expect([...g.attributes.color.array.slice(0, 3)]).toEqual([1, 0, 0]);
    expect(g.attributes.glow.getX(0)).toBe(0);
    expect(g.attributes.glow.getX(last)).toBe(1);
    expect(g.attributes.position.getX(last)).toBeGreaterThan(4);
  });
});
