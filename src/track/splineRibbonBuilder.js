/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Continuous 3D Spline Ribbon Mesh Builder
 * GEMINI.md §1.2, §3.1 & §3.2 Standard:
 * - Replaces flat disconnected road slabs with continuous, subdivided 3D spline ribbons
 * - Zero runtime BufferGeometry allocations: pre-allocates high-resolution ribbon chunks and
 *   deforms their Float32Array vertex/normal/UV buffers in-place when recycling chunks ahead
 * - Integrates:
 *   1. Main 3-Lane Banked Cyber-Asphalt Deck (deformed seamlessly along FrenetTrackSpline)
 *   2. Left & Right Illuminated Energy Guardrails (following exact spline curvature & ramps)
 *   3. Upper Split-Route Skyway Deck (automatically emerges during split zones)
 *   4. Pit-Lane Emerald Repair Shoulder Strip
 * - Arches, ramp gates and other objects beside the road live in trackProps.js
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { createTrackFrame } from '../math/spline3d.js';
import { flipWinding } from '../graphics/meshBatcher.js';

const _frame = createTrackFrame();
const _vLeft = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vCenter = new THREE.Vector3();

export class SplineRibbonBuilder {
  constructor(rowsPerChunk = 12) {
    this.rowsPerChunk = rowsPerChunk; // 12 subdivisions along each 50m chunk = 4.16m resolution
    this.segmentLength = CONFIG.PHYSICS.TRACK_SEGMENT_LENGTH;
    this.baseWidth = CONFIG.PHYSICS.MAX_LANE_X * 2 + 4; // 33m wide
  }

  /**
   * Allocate a reusable, deformable 3D ribbon chunk group with pre-allocated BufferGeometries.
   * @param {object} materials `{ roadMat, railMat, splitMat, pitMat }`
   * @returns {object} Chunk descriptor
   */
  createDeformableChunk(materials) {
    const group = new THREE.Group();
    const rows = this.rowsPerChunk;

    // 1. Main Road Ribbon Geometry (1 width segment x `rows` length segments)
    const roadGeo = new THREE.PlaneGeometry(this.baseWidth, this.segmentLength, 2, rows);
    roadGeo.rotateX(-Math.PI / 2);
    // deformChunk writes row 0 at the chunk start (near end), the reverse of the template's
    // row order, which turns the faces downward: flip once so the single-sided road faces up.
    flipWinding(roadGeo);
    const roadMesh = new THREE.Mesh(roadGeo, materials.roadMat);
    roadMesh.frustumCulled = false;
    group.add(roadMesh);

    // 2. Left & right guardrails: two ribbons in one geometry, so one draw call
    const railGeo = new THREE.PlaneGeometry(0.65, this.segmentLength, 1, rows * 2 + 1);
    const railIndex = railGeo.index.array;
    railIndex.fill(0, rows * 6, rows * 6 + 6); // no quad between the two ribbons
    const railMesh = new THREE.Mesh(railGeo, materials.railMat);
    railMesh.frustumCulled = false;
    group.add(railMesh);

    // 3. Upper Split-Route Skyway Ribbon (visible when chunk overlaps a `split` zone)
    const splitGeo = new THREE.PlaneGeometry(11.0, this.segmentLength, 1, rows);
    splitGeo.rotateX(-Math.PI / 2);
    flipWinding(splitGeo);
    const splitMesh = new THREE.Mesh(splitGeo, materials.splitMat || materials.roadMat);
    splitMesh.visible = false;
    splitMesh.frustumCulled = false;
    group.add(splitMesh);

    // 4. Pit-Lane Shield Repair Strip (visible when chunk overlaps a `pit` zone)
    const pitGeo = new THREE.PlaneGeometry(4.2, this.segmentLength, 1, rows);
    pitGeo.rotateX(-Math.PI / 2);
    const pitMesh = new THREE.Mesh(pitGeo, materials.pitMat || materials.railMat);
    pitMesh.visible = false;
    pitMesh.frustumCulled = false;
    group.add(pitMesh);

    return {
      group,
      startS: 0,
      endS: this.segmentLength,
      roadGeo,
      roadMesh,
      railGeo,
      railMesh,
      splitGeo,
      splitMesh,
      pitGeo,
      pitMesh
    };
  }

  /**
   * Deform all vertices of `chunk` in-place along `spline` from `startS` to `startS + segmentLength`.
   * Zero heap allocations (§1.2).
   * @param {object} chunk
   * @param {number} startS
   * @param {import('../math/spline3d.js').FrenetTrackSpline} spline
   */
  deformChunk(chunk, startS, spline) {
    const rows = this.rowsPerChunk;
    const len = this.segmentLength;
    chunk.startS = startS;
    chunk.endS = startS + len;

    // Position chunk group at origin so deformed world-space vertices align seamlessly
    chunk.group.position.set(0, 0, 0);
    chunk.group.rotation.set(0, 0, 0);

    const roadPosAttr = chunk.roadGeo.attributes.position;
    const roadArr = roadPosAttr.array;

    const railArr = chunk.railGeo.attributes.position.array;
    const splitArr = chunk.splitGeo.attributes.position.array;
    const pitArr = chunk.pitGeo.attributes.position.array;

    let firstSplitRow = rows + 1;
    let lastSplitRow = -1;
    let hasPit = false;

    for (let r = 0; r <= rows; r++) {
      const vFrac = r / rows;
      const s = startS + vFrac * len;
      spline.evaluateFrame(s, _frame);

      const halfW = _frame.halfWidth;
      const rampY = _frame.rampHeight;

      if (_frame.splitUpperY > 0) {
        firstSplitRow = Math.min(firstSplitRow, r);
        lastSplitRow = r;
      }
      if (_frame.pitLaneSide !== 0) hasPit = true;

      // Compute Left (-halfW), Center (0), and Right (+halfW) road vertices in world space
      _vCenter.copy(_frame.position).addScaledVector(_frame.normal, rampY);
      _vLeft.copy(_vCenter).addScaledVector(_frame.binormal, -halfW);
      _vRight.copy(_vCenter).addScaledVector(_frame.binormal, halfW);

      // PlaneGeometry with widthSegments=2 has 3 vertices per row: [left, center, right]
      const rowBase3 = r * 3 * 3;
      roadArr[rowBase3] = _vLeft.x;
      roadArr[rowBase3 + 1] = _vLeft.y;
      roadArr[rowBase3 + 2] = _vLeft.z;

      roadArr[rowBase3 + 3] = _vCenter.x;
      roadArr[rowBase3 + 4] = _vCenter.y;
      roadArr[rowBase3 + 5] = _vCenter.z;

      roadArr[rowBase3 + 6] = _vRight.x;
      roadArr[rowBase3 + 7] = _vRight.y;
      roadArr[rowBase3 + 8] = _vRight.z;

      // Left & Right Guardrails (widthSegments=1 -> 2 vertices per row)
      const railBase2 = r * 2 * 3;
      const rightBase = (rows + 1 + r) * 2 * 3;
      const railHeight = 0.36;
      railArr[railBase2] = _vLeft.x - _frame.binormal.x * 0.4;
      railArr[railBase2 + 1] = _vLeft.y + _frame.normal.y * railHeight;
      railArr[railBase2 + 2] = _vLeft.z - _frame.binormal.z * 0.4;

      railArr[railBase2 + 3] = _vLeft.x + _frame.binormal.x * 0.25;
      railArr[railBase2 + 4] = _vLeft.y + _frame.normal.y * railHeight;
      railArr[railBase2 + 5] = _vLeft.z + _frame.binormal.z * 0.25;

      railArr[rightBase] = _vRight.x - _frame.binormal.x * 0.25;
      railArr[rightBase + 1] = _vRight.y + _frame.normal.y * railHeight;
      railArr[rightBase + 2] = _vRight.z - _frame.binormal.z * 0.25;

      railArr[rightBase + 3] = _vRight.x + _frame.binormal.x * 0.4;
      railArr[rightBase + 4] = _vRight.y + _frame.normal.y * railHeight;
      railArr[rightBase + 5] = _vRight.z + _frame.binormal.z * 0.4;

      // Upper Split-Route Skyway Deck (elevated by splitUpperY in center-top)
      const splitY = _frame.splitUpperY;
      const splitHalfW = CONFIG.PHYSICS.SKYWAY_HALF_WIDTH;
      splitArr[railBase2] = _vCenter.x - _frame.binormal.x * splitHalfW + _frame.normal.x * splitY;
      splitArr[railBase2 + 1] = _vCenter.y - _frame.binormal.y * splitHalfW + _frame.normal.y * splitY;
      splitArr[railBase2 + 2] = _vCenter.z - _frame.binormal.z * splitHalfW + _frame.normal.z * splitY;

      splitArr[railBase2 + 3] = _vCenter.x + _frame.binormal.x * splitHalfW + _frame.normal.x * splitY;
      splitArr[railBase2 + 4] = _vCenter.y + _frame.binormal.y * splitHalfW + _frame.normal.y * splitY;
      splitArr[railBase2 + 5] = _vCenter.z + _frame.binormal.z * splitHalfW + _frame.normal.z * splitY;

      // Pit-Lane Repair Shoulder Strip
      const pitSide = _frame.pitLaneSide || 1;
      const pitCenterOffset = pitSide * (halfW - 2.4);
      pitArr[railBase2] = _vCenter.x + _frame.binormal.x * (pitCenterOffset - 1.8);
      pitArr[railBase2 + 1] = _vCenter.y + 0.06;
      pitArr[railBase2 + 2] = _vCenter.z + _frame.binormal.z * (pitCenterOffset - 1.8);

      pitArr[railBase2 + 3] = _vCenter.x + _frame.binormal.x * (pitCenterOffset + 1.8);
      pitArr[railBase2 + 4] = _vCenter.y + 0.06;
      pitArr[railBase2 + 5] = _vCenter.z + _frame.binormal.z * (pitCenterOffset + 1.8);
    }

    roadPosAttr.needsUpdate = true;
    chunk.roadGeo.computeVertexNormals();

    chunk.railGeo.attributes.position.needsUpdate = true;

    chunk.splitMesh.visible = lastSplitRow >= 0;
    if (chunk.splitMesh.visible) {
      // Include the two joins but skip flat quads coincident with the lower road.
      // Each strip of the indexed plane uses two triangles (six indices).
      const first = Math.max(0, firstSplitRow - 1);
      const end = Math.min(rows, lastSplitRow + 1);
      chunk.splitGeo.setDrawRange(first * 6, (end - first) * 6);
      chunk.splitGeo.attributes.position.needsUpdate = true;
      chunk.splitGeo.computeVertexNormals();
    }

    chunk.pitMesh.visible = hasPit;
    if (hasPit) {
      chunk.pitGeo.attributes.position.needsUpdate = true;
    }
  }
}
