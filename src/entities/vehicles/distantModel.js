// @ts-check
/**
 * CYBERDRIVE 2099 — One-draw-call copy of a car for when it is far away.
 */

import * as THREE from 'three';
import { mergeParts, createPartsMaterial } from '../entityBatch.js';
import { flipWinding } from '../../graphics/meshBatcher.js';

/** How much painted panels shine by themselves, like the emissive paint they stand for. */
const PAINT_GLOW = 0.2;

/** Shared by every distant car: the colours are in the geometry. @type {THREE.Material|null} */
let sharedMaterial = null;

/**
 * Bake everything solid under `car` into a single mesh. Flames and the underglow are left out.
 * @param {THREE.Object3D} car
 * @returns {THREE.Mesh}
 */
export function createDistantModel(car) {
  car.updateMatrixWorld(true);
  const toCar = car.matrixWorld.clone().invert();
  const matrix = new THREE.Matrix4();
  /** @type {import('../entityBatch.js').Part[]} */
  const parts = [];
  car.traverse((object) => {
    const mesh = /** @type {THREE.Mesh} */ (object);
    if (!mesh.isMesh) return;
    const material = /** @type {any} */ (mesh.material);
    if (!material.color || material.blending === THREE.AdditiveBlending) return;
    matrix.multiplyMatrices(toCar, mesh.matrixWorld);
    const geometry = mesh.geometry.clone().applyMatrix4(matrix);
    if (matrix.determinant() < 0) flipWinding(geometry);
    geometry.clearGroups();
    const glow = material.isMeshBasicMaterial ? 1 : (material.emissiveIntensity > 0 && material.emissive.getHex() ? PAINT_GLOW : 0);
    parts.push({ geometry, color: material.color.getHex(), glow });
  });
  sharedMaterial ||= createPartsMaterial();
  const model = new THREE.Mesh(mergeParts(parts), sharedMaterial);
  for (const part of parts) part.geometry.dispose();
  return model;
}
