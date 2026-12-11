// @ts-check
/**
 * CYBERDRIVE 2099 — Static mesh batching (draw-call budget, GEMINI §1.4 / §7).
 *
 * Procedural cars are assembled from dozens of small meshes that never move relative
 * to each other. `batchStaticMeshes` merges them, at build time, into one mesh per
 * material (and shadow / attribute layout), in place:
 *  - `keep` objects (spinning wheels, steering pivots, DRS flaps) become batch roots of
 *    their own: their descendants are merged relative to them, so they still animate;
 *  - `exclude` objects (meshes animated individually, such as thruster flames) are left
 *    exactly as they are;
 *  - invisible meshes, multi-material, instanced, skinned and morphed meshes and anything
 *    with `userData.noBatch` are never merged.
 * Mirrored parts (negative-determinant transforms) get their triangle winding flipped
 * so single-sided materials keep facing outwards. World-space geometry is unchanged.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _inv = new THREE.Matrix4();
const _rel = new THREE.Matrix4();

/**
 * @param {THREE.Object3D} root
 * @param {{ keep?: Array<THREE.Object3D|null|undefined>, exclude?: Array<THREE.Object3D|null|undefined> }} [opts]
 * @returns {{ before: number, after: number }} mesh counts under root
 */
export function batchStaticMeshes(root, opts = {}) {
  const keep = new Set(/** @type {THREE.Object3D[]} */ ((opts.keep || []).filter(Boolean)));
  const exclude = new Set(/** @type {THREE.Object3D[]} */ ((opts.exclude || []).filter(Boolean)));
  root.updateMatrixWorld(true);
  const before = countMeshes(root);

  /** @type {Map<THREE.Object3D, Map<string, THREE.Mesh[]>>} batch root -> key -> meshes */
  const buckets = new Map();
  root.traverse((obj) => {
    const mesh = /** @type {THREE.Mesh} */ (obj);
    if (!mesh.isMesh || !canBatch(mesh, keep, exclude)) return;
    const batchRoot = nearestBatchRoot(mesh, root, keep, exclude);
    if (!batchRoot) return; // under an excluded subtree
    const key = bucketKey(mesh);
    let byKey = buckets.get(batchRoot);
    if (!byKey) {
      byKey = new Map();
      buckets.set(batchRoot, byKey);
    }
    const list = byKey.get(key);
    if (list) list.push(mesh);
    else byKey.set(key, [mesh]);
  });

  for (const [batchRoot, byKey] of buckets) {
    _inv.copy(batchRoot.matrixWorld).invert();
    for (const meshes of byKey.values()) {
      if (meshes.length < 2) continue;
      const merged = mergeMeshes(meshes, _inv);
      if (!merged) continue;
      batchRoot.add(merged);
      for (const m of meshes) {
        if (m.parent) m.parent.remove(m);
      }
    }
  }
  pruneEmptyGroups(root, keep, exclude);
  return { before, after: countMeshes(root) };
}

/**
 * @param {THREE.Mesh} mesh
 * @param {Set<THREE.Object3D>} keep
 * @param {Set<THREE.Object3D>} exclude
 */
function canBatch(mesh, keep, exclude) {
  if (keep.has(mesh) || exclude.has(mesh)) return false;
  if (!mesh.visible || mesh.userData.noBatch) return false;
  if (Array.isArray(mesh.material)) return false;
  const any = /** @type {any} */ (mesh);
  if (any.isInstancedMesh || any.isSkinnedMesh || any.isBatchedMesh) return false;
  const geo = mesh.geometry;
  if (!geo || !geo.isBufferGeometry || !geo.attributes.position) return false;
  if (geo.morphAttributes && Object.keys(geo.morphAttributes).length > 0) return false;
  // geometry groups only matter with a material array (rejected above); single-material
  // meshes draw the whole geometry, so groups are cleared when merging.
  return true;
}

/**
 * Nearest ancestor that is the root or a kept object; null if an excluded or hidden
 * object sits in between (its subtree is left alone).
 * @param {THREE.Object3D} mesh
 * @param {THREE.Object3D} root
 * @param {Set<THREE.Object3D>} keep
 * @param {Set<THREE.Object3D>} exclude
 */
function nearestBatchRoot(mesh, root, keep, exclude) {
  let p = mesh.parent;
  while (p) {
    if (exclude.has(p) || !p.visible) return null;
    if (p === root || keep.has(p)) return p;
    p = p.parent;
  }
  return null;
}

/** @param {THREE.Mesh} mesh */
function bucketKey(mesh) {
  const geo = mesh.geometry;
  const attrs = Object.keys(geo.attributes).sort().map((name) => `${name}:${geo.attributes[name].itemSize}`).join(',');
  const mat = /** @type {THREE.Material} */ (mesh.material);
  return `${mat.uuid}|${mesh.castShadow ? 1 : 0}${mesh.receiveShadow ? 1 : 0}|${mesh.renderOrder}|${mesh.frustumCulled ? 1 : 0}|${attrs}`;
}

/**
 * Bake each mesh into the batch root's space and merge.
 * @param {THREE.Mesh[]} meshes
 * @param {THREE.Matrix4} rootInverse
 * @returns {THREE.Mesh|null}
 */
function mergeMeshes(meshes, rootInverse) {
  const allIndexed = meshes.every((m) => m.geometry.index !== null);
  /** @type {THREE.BufferGeometry[]} */
  const geos = [];
  for (const m of meshes) {
    let g = m.geometry.clone();
    if (!allIndexed && g.index) g = g.toNonIndexed();
    // only the attributes every mesh in the bucket shares (bucketKey makes them equal)
    _rel.multiplyMatrices(rootInverse, m.matrixWorld);
    g.applyMatrix4(_rel);
    if (_rel.determinant() < 0) flipWinding(g);
    g.clearGroups();
    geos.push(g);
  }
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) return null;
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  const first = meshes[0];
  const out = new THREE.Mesh(merged, first.material);
  out.name = 'batched';
  out.castShadow = first.castShadow;
  out.receiveShadow = first.receiveShadow;
  out.renderOrder = first.renderOrder;
  out.frustumCulled = first.frustumCulled;
  out.userData.batchedFrom = meshes.length;
  return out;
}

/**
 * Reverse every triangle (after a mirroring transform) so front faces stay outside.
 * @param {THREE.BufferGeometry} g
 */
export function flipWinding(g) {
  if (g.index) {
    const idx = g.index.array;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const t = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = t;
    }
    g.index.needsUpdate = true;
    return;
  }
  for (const name of Object.keys(g.attributes)) {
    const attr = /** @type {THREE.BufferAttribute} */ (g.attributes[name]);
    const a = attr.array;
    const n = attr.itemSize;
    for (let v = 0; v + 2 < attr.count; v += 3) {
      const b = (v + 1) * n;
      const c = (v + 2) * n;
      for (let k = 0; k < n; k++) {
        const t = a[b + k];
        a[b + k] = a[c + k];
        a[c + k] = t;
      }
    }
    attr.needsUpdate = true;
  }
}

/**
 * Remove groups left empty by batching (never the root, kept or excluded objects).
 * @param {THREE.Object3D} root
 * @param {Set<THREE.Object3D>} keep
 * @param {Set<THREE.Object3D>} exclude
 */
function pruneEmptyGroups(root, keep, exclude) {
  /** @type {THREE.Object3D[]} */
  const empties = [];
  root.traverse((o) => {
    if (o !== root && !keep.has(o) && !exclude.has(o) && o.type === 'Group' && o.children.length === 0) empties.push(o);
  });
  for (const o of empties) {
    let node = o;
    // walk up removing chains of now-empty groups
    while (node && node !== root && !keep.has(node) && !exclude.has(node) && node.type === 'Group' && node.children.length === 0) {
      const parent = node.parent;
      if (!parent) break;
      parent.remove(node);
      node = parent;
    }
  }
}

/** @param {THREE.Object3D} root */
export function countMeshes(root) {
  let n = 0;
  root.traverse((o) => {
    if (/** @type {THREE.Mesh} */ (o).isMesh) n++;
  });
  return n;
}
