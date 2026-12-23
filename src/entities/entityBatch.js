// @ts-check
/**
 * CYBERDRIVE 2099 — Draws traffic, hazards, pickups and shots with one draw call per model.
 * The game moves plain Object3Ds, which are not in the scene themselves; once per frame the
 * visible ones are copied into an InstancedMesh per model.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * One part of a model.
 * @typedef {object} Part
 * @property {THREE.BufferGeometry} geometry
 * @property {number} color
 * @property {number} [glow]  0 (default) lit only .. 1 light source in its own colour
 * @property {[number, number, number]} [at]
 */

/**
 * Merge parts into one geometry with a colour and a glow per vertex.
 * @param {Part[]} parts
 * @returns {THREE.BufferGeometry}
 */
export function mergeParts(parts) {
  const color = new THREE.Color();
  const pieces = parts.map((part) => {
    const g = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    if (part.at) g.translate(...part.at);
    g.deleteAttribute('uv');
    const n = g.attributes.position.count;
    const colors = new Float32Array(n * 3);
    color.set(part.color);
    for (let i = 0; i < n; i++) color.toArray(colors, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(n).fill(part.glow || 0), 1));
    return g;
  });
  const merged = mergeGeometries(pieces);
  for (const g of pieces) g.dispose();
  return merged;
}

/** Painted metal whose vertices can shine in their own colour. */
export function createPartsMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.8, roughness: 0.24 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 1.0 - step(0.99, vGlow);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor * vGlow;');
  };
  material.customProgramCacheKey = () => 'entity-parts';
  return material;
}

export class EntityBatch {
  constructor() {
    this.root = new THREE.Group();
    /** @type {{ mesh: THREE.InstancedMesh, objects: THREE.Object3D[] }[]} */
    this.models = [];
  }

  /**
   * @param {THREE.BufferGeometry} geometry
   * @param {THREE.Material} material
   * @param {THREE.Object3D[]} objects  every object that will ever be drawn with this model
   */
  addModel(geometry, material, objects) {
    const mesh = new THREE.InstancedMesh(geometry, material, objects.length);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false; // spread along the whole visible road
    mesh.count = 0;
    mesh.visible = false;
    this.root.add(mesh);
    this.models.push({ mesh, objects });
  }

  /** Copy where the visible objects are now. */
  sync() {
    for (let m = 0; m < this.models.length; m++) {
      const { mesh, objects } = this.models[m];
      let count = 0;
      for (let i = 0; i < objects.length; i++) {
        const object = objects[i];
        if (!object.visible || (object.parent && !object.parent.visible)) continue;
        object.updateWorldMatrix(true, false);
        mesh.setMatrixAt(count++, object.matrixWorld);
      }
      mesh.count = count;
      mesh.visible = count > 0;
      if (count > 0) mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
