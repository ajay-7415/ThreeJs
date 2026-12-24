// @ts-check
/**
 * CYBERDRIVE 2099 — One-draw-call copy of a car for when it is far away.
 */

import * as THREE from 'three';
import { CAR_ORDER, createCarSurfaceMaterial } from './carSurface.js';

/** Shared by every distant car: the colours are in the geometry. @type {THREE.Material|null} */
let sharedMaterial = null;

/**
 * @param {THREE.Object3D} car  group of a car from createHypercarMesh
 * @returns {THREE.Mesh}
 */
export function createDistantModel(car) {
  sharedMaterial ||= createCarSurfaceMaterial();
  const model = new THREE.Mesh(car.userData.buildDistant(), sharedMaterial);
  model.renderOrder = CAR_ORDER; // like the full model: over the light on the road
  return model;
}
