/**
 * Draw-call budget: static car parts are merged per material at build time, while
 * animated parts (wheels, steering pivots, DRS flaps, flames, underglow) keep working.
 */

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { batchStaticMeshes, countMeshes, flipWinding } from '../src/graphics/meshBatcher.js';
import { createHypercarMesh, createGhostHypercarMesh } from '../src/entities/vehicles/vehicleCatalog.js';
import { CONFIG } from '../src/config/constants.js';

/** World-space bounding box of every visible mesh under root. */
function worldBox(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  root.traverse((o) => {
    if (o.isMesh && o.visible) box.expandByObject(o, true); // by vertex: a tilted wheel has no axis-aligned box
  });
  return box;
}

/** Total triangles under root. */
function triangles(root) {
  let n = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    n += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });
  return n;
}

const isAttached = (obj, root) => {
  for (let p = obj; p; p = p.parent) if (p === root) return true;
  return false;
};

describe('batchStaticMeshes', () => {
  it('merges same-material meshes and keeps world-space geometry', () => {
    const root = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial();
    const other = new THREE.MeshBasicMaterial();
    const sub = new THREE.Group();
    sub.position.set(3, 0, 0);
    sub.rotation.y = 0.7;
    root.add(sub);
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), i % 2 ? mat : other);
      m.position.set(i, i * 0.5, -i);
      (i < 3 ? root : sub).add(m);
    }
    const box0 = worldBox(root);
    const tris0 = triangles(root);
    const res = batchStaticMeshes(root);
    expect(res).toEqual({ before: 5, after: 2 });
    expect(triangles(root)).toBe(tris0);
    const box1 = worldBox(root);
    expect(box1.min.distanceTo(box0.min)).toBeLessThan(1e-5);
    expect(box1.max.distanceTo(box0.max)).toBeLessThan(1e-5);
    expect(sub.parent).toBeNull(); // emptied group pruned
  });

  it('kept subtrees stay animatable and excluded meshes are untouched', () => {
    const root = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial();
    const wheel = new THREE.Group();
    wheel.position.set(1, 0, 1);
    root.add(wheel);
    const a = new THREE.Mesh(new THREE.BoxGeometry(), mat);
    const b = new THREE.Mesh(new THREE.BoxGeometry(), mat);
    b.position.x = 0.3;
    wheel.add(a, b);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(), mat);
    const body1 = new THREE.Mesh(new THREE.BoxGeometry(), mat);
    const body2 = new THREE.Mesh(new THREE.BoxGeometry(), mat);
    body2.position.z = 2;
    root.add(flame, body1, body2);
    batchStaticMeshes(root, { keep: [wheel], exclude: [flame] });
    expect(wheel.parent).toBe(root);
    expect(wheel.children).toHaveLength(1); // a + b merged, relative to the wheel
    expect(flame.parent).toBe(root);
    expect(countMeshes(root)).toBe(3); // wheel batch, flame, body batch
    // spinning the wheel moves its merged mesh
    const before = worldBox(wheel).getCenter(new THREE.Vector3());
    wheel.rotation.y = Math.PI;
    const after = worldBox(wheel).getCenter(new THREE.Vector3());
    expect(after.distanceTo(before)).toBeGreaterThan(0.1);
  });

  it('mirrored parts keep outward-facing triangles', () => {
    const root = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial();
    const left = new THREE.Mesh(new THREE.BoxGeometry(), mat);
    const right = new THREE.Mesh(new THREE.BoxGeometry(), mat);
    right.scale.x = -1;
    right.position.x = 3;
    root.add(left, right);
    batchStaticMeshes(root);
    const g = root.children[0].geometry;
    const pos = g.attributes.position;
    const idx = g.index;
    // every face normal from winding must agree with the stored vertex normal
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3(), n = new THREE.Vector3();
    for (let t = 0; t < idx.count; t += 3) {
      va.fromBufferAttribute(pos, idx.getX(t));
      vb.fromBufferAttribute(pos, idx.getX(t + 1));
      vc.fromBufferAttribute(pos, idx.getX(t + 2));
      const face = new THREE.Triangle(va, vb, vc).getNormal(new THREE.Vector3());
      n.fromBufferAttribute(g.attributes.normal, idx.getX(t));
      expect(face.dot(n)).toBeGreaterThan(0.9);
    }
  });

  it('flipWinding reverses non-indexed triangles', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    flipWinding(g);
    expect(Array.from(g.attributes.position.array)).toEqual([0, 0, 0, 0, 1, 0, 1, 0, 0]);
  });
});

describe('hypercar draw calls', () => {
  it('every car is batched without losing geometry or animated parts', () => {
    const rows = [];
    for (let i = 0; i < CONFIG.SHIPS.length; i++) {
      for (const simplified of [false, true]) {
        const raw = createHypercarMesh(i, { simplified, batch: false });
        const out = createHypercarMesh(i, { simplified });
        const before = countMeshes(raw.group);
        const after = countMeshes(out.group);
        rows.push(`${i}${simplified ? 's' : ''}:${before}->${after}`);
        expect(after).toBeLessThan(before);
        expect(triangles(out.group)).toBe(triangles(raw.group));
        const b0 = worldBox(raw.group);
        const b1 = worldBox(out.group);
        expect(b1.min.distanceTo(b0.min)).toBeLessThan(1e-4);
        expect(b1.max.distanceTo(b0.max)).toBeLessThan(1e-4);
        for (const part of [...out.wheels, ...out.frontPivots, ...out.drsFlaps, ...out.thrusterFlames, out.underglowMesh]) {
          if (part) expect(isAttached(part, out.group)).toBe(true);
        }
      }
    }
    console.log('[batch] meshes per car', rows.join(' '));
  });

  it('no car material is transmissive (that would add a full scene re-render per frame)', () => {
    for (let i = 0; i < CONFIG.SHIPS.length; i++) {
      createHypercarMesh(i).group.traverse((o) => {
        if (o.isMesh && !Array.isArray(o.material)) expect(o.material.transmission || 0).toBe(0);
      });
    }
  });

  it('ghost cars still use the ghost material everywhere', () => {
    const ghost = createGhostHypercarMesh(2, 0x00ffff);
    ghost.group.traverse((o) => {
      if (o.isMesh && o !== ghost.underglowMesh) expect(o.material).toBe(ghost.ghostMaterial);
    });
  });
});
