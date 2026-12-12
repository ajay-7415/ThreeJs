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
 *   4. Enclosed Neon Tunnel Rib Arches (automatically activates inside tunnel zones)
 *   5. Launch Ramp Chevron Lip & Pit-Lane Emerald Repair Shoulder Strip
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
   * @param {object} materials `{ roadMat, railMat, archMat, splitMat, pitMat, rampMat }`
   * @param {number} chunkIndex
   * @returns {object} Chunk descriptor
   */
  createDeformableChunk(materials, chunkIndex) {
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

    // 2. Left & Right Continuous Deformable Guardrail Ribbons
    const leftRailGeo = new THREE.PlaneGeometry(0.65, this.segmentLength, 1, rows);
    leftRailGeo.rotateX(-Math.PI / 2);
    const leftRailMesh = new THREE.Mesh(leftRailGeo, materials.railMat);
    leftRailMesh.frustumCulled = false;

    const rightRailGeo = new THREE.PlaneGeometry(0.65, this.segmentLength, 1, rows);
    rightRailGeo.rotateX(-Math.PI / 2);
    const rightRailMesh = new THREE.Mesh(rightRailGeo, materials.railMat);
    rightRailMesh.frustumCulled = false;
    group.add(leftRailMesh, rightRailMesh);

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

    // 5. Tunnel Vault Arches & Holographic Gantry Ribs (3 arches per chunk)
    const arches = [];
    const archGeo = new THREE.TorusGeometry(this.baseWidth * 0.52, 0.32, 6, 20, Math.PI);
    for (let a = 0; a < 3; a++) {
      const archMesh = new THREE.Mesh(archGeo, materials.archMat);
      archMesh.visible = (a === 0 && chunkIndex % 2 === 0);
      group.add(archMesh);
      arches.push({ mesh: archMesh, rowFraction: a / 3 });
    }

    // 6. Launch Ramp Kicker Gate Indicator (visible when chunk contains a ramp lip)
    const rampGateGeo = new THREE.BoxGeometry(this.baseWidth * 0.85, 0.35, 2.2);
    const rampGateMesh = new THREE.Mesh(rampGateGeo, materials.rampMat || materials.railMat);
    rampGateMesh.visible = false;
    group.add(rampGateMesh);

    return {
      group,
      startS: 0,
      endS: this.segmentLength,
      roadGeo,
      roadMesh,
      leftRailGeo,
      leftRailMesh,
      rightRailGeo,
      rightRailMesh,
      splitGeo,
      splitMesh,
      pitGeo,
      pitMesh,
      arches,
      rampGateMesh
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

    const leftRailArr = chunk.leftRailGeo.attributes.position.array;
    const rightRailArr = chunk.rightRailGeo.attributes.position.array;
    const splitArr = chunk.splitGeo.attributes.position.array;
    const pitArr = chunk.pitGeo.attributes.position.array;

    let firstSplitRow = rows + 1;
    let lastSplitRow = -1;
    let hasPit = false;
    let maxRampHeight = 0;
    let rampEndS = startS + len * 0.5;
    let maxTunnel = 0;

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
      if (_frame.tunnelFactor > maxTunnel) maxTunnel = _frame.tunnelFactor;
      if (rampY > maxRampHeight) {
        maxRampHeight = rampY;
        rampEndS = s;
      }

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
      const railHeight = 0.36;
      leftRailArr[railBase2] = _vLeft.x - _frame.binormal.x * 0.4;
      leftRailArr[railBase2 + 1] = _vLeft.y + _frame.normal.y * railHeight;
      leftRailArr[railBase2 + 2] = _vLeft.z - _frame.binormal.z * 0.4;

      leftRailArr[railBase2 + 3] = _vLeft.x + _frame.binormal.x * 0.25;
      leftRailArr[railBase2 + 4] = _vLeft.y + _frame.normal.y * railHeight;
      leftRailArr[railBase2 + 5] = _vLeft.z + _frame.binormal.z * 0.25;

      rightRailArr[railBase2] = _vRight.x - _frame.binormal.x * 0.25;
      rightRailArr[railBase2 + 1] = _vRight.y + _frame.normal.y * railHeight;
      rightRailArr[railBase2 + 2] = _vRight.z - _frame.binormal.z * 0.25;

      rightRailArr[railBase2 + 3] = _vRight.x + _frame.binormal.x * 0.4;
      rightRailArr[railBase2 + 4] = _vRight.y + _frame.normal.y * railHeight;
      rightRailArr[railBase2 + 5] = _vRight.z + _frame.binormal.z * 0.4;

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

    chunk.leftRailGeo.attributes.position.needsUpdate = true;
    chunk.rightRailGeo.attributes.position.needsUpdate = true;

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

    // Position Tunnel Arches / Holographic Gates along the spline
    for (let a = 0; a < chunk.arches.length; a++) {
      const archInfo = chunk.arches[a];
      const archS = startS + archInfo.rowFraction * len;
      spline.evaluateFrame(archS, _frame);

      const showArch = (_frame.tunnelFactor > 0.1) || (a === 0 && Math.floor(startS / len) % 3 === 0);
      archInfo.mesh.visible = showArch;
      if (showArch) {
        archInfo.mesh.position.copy(_frame.position).addScaledVector(_frame.normal, _frame.rampHeight);
        archInfo.mesh.rotation.set(_frame.pitch, _frame.yaw, _frame.roll);
      }
    }

    // Position Launch Ramp Kicker Bar if a ramp peak exists in this chunk
    if (maxRampHeight > 1.2) {
      spline.evaluateFrame(rampEndS, _frame);
      chunk.rampGateMesh.visible = true;
      chunk.rampGateMesh.position.copy(_frame.position).addScaledVector(_frame.normal, _frame.rampHeight + 0.18);
      chunk.rampGateMesh.rotation.set(_frame.pitch, _frame.yaw, _frame.roll);
    } else {
      chunk.rampGateMesh.visible = false;
    }
  }
}

