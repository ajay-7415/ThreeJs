/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Continuous 3D Spline Ribbon Mesh Builder
 * GEMINI.md §1.2, §3.1 & §3.2 Standard:
 * - Replaces flat disconnected road slabs with continuous, subdivided 3D spline ribbons
 * - Zero runtime BufferGeometry allocations: pre-allocates high-resolution ribbon chunks and
 *   deforms their Float32Array vertex/normal/UV buffers in-place when recycling chunks ahead
 * - Integrates:
 *   1. Main 3-Lane Banked Cyber-Asphalt Deck (deformed seamlessly along FrenetTrackSpline)
 *   2. Road slab with illuminated guardrails (roadStructure.js)
 *   3. Upper Split-Route Skyway Deck (automatically emerges during split zones)
 *   4. Pit-Lane Emerald Repair Shoulder Strip
 * - Arches, ramp gates and other objects beside the road live in trackProps.js
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { createTrackFrame } from '../math/spline3d.js';
import { flipWinding } from '../graphics/meshBatcher.js';
import { createStructureGeometry, writeStructureRow, collapseStructureRow, ROAD_RIBBONS, DECK_RIBBONS } from './roadStructure.js';

const _frame = createTrackFrame();
const _vLeft = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vCenter = new THREE.Vector3();
const _vNormal = new THREE.Vector3();

/** Distance (m) between the two cross-sections at a place where the road ends abruptly. */
const EDGE = 0.002;

/** Point the normals of a row up from a surface that climbs by `slope`. */
function writeNormals(out, first, count, frame, slope) {
  _vNormal.copy(frame.normal).addScaledVector(frame.tangent, -slope).normalize();
  for (let v = first; v < first + count; v++) _vNormal.toArray(out, v * 3);
}

/** Tell the road shader which way is right, and how far along the course a row is. */
function writeCourse(out, first, count, frame, s) {
  for (let v = first; v < first + count; v++) {
    frame.binormal.toArray(out, v * 4);
    out[v * 4 + 3] = s;
  }
}

/** Room for writeCourse. */
function addCourse(geometry) {
  geometry.setAttribute('aCourse', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 4), 4));
}

export class SplineRibbonBuilder {
  constructor(rowsPerChunk = 12) {
    this.rowsPerChunk = rowsPerChunk; // 12 subdivisions along each 50m chunk = 4.16m resolution
    this.segmentLength = CONFIG.PHYSICS.TRACK_SEGMENT_LENGTH;
    this.baseWidth = CONFIG.PHYSICS.MAX_LANE_X * 2 + 4; // 33m wide
    /** Distance of each row from the start of the chunk being deformed. */
    this.rowAt = new Float64Array(rowsPerChunk + 1);
  }

  /**
   * Allocate a reusable, deformable 3D ribbon chunk group with pre-allocated BufferGeometries.
   * @param {object} materials `{ roadMat, railMat, structureMat, splitMat, pitMat }`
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
    addCourse(roadGeo);
    const roadMesh = new THREE.Mesh(roadGeo, materials.roadMat);
    roadMesh.frustumCulled = false;
    group.add(roadMesh);

    // 2. Slab and guardrails
    const structureGeo = createStructureGeometry(ROAD_RIBBONS, rows);
    const structureMesh = new THREE.Mesh(structureGeo, materials.structureMat || materials.railMat);
    structureMesh.frustumCulled = false;
    group.add(structureMesh);

    // 3. Upper Split-Route Skyway Ribbon (visible when chunk overlaps a `split` zone)
    const splitGeo = new THREE.PlaneGeometry(CONFIG.PHYSICS.SKYWAY_HALF_WIDTH * 2, this.segmentLength, 1, rows);
    splitGeo.rotateX(-Math.PI / 2);
    flipWinding(splitGeo);
    addCourse(splitGeo);
    const splitMesh = new THREE.Mesh(splitGeo, materials.splitMat || materials.roadMat);
    splitMesh.visible = false;
    splitMesh.frustumCulled = false;
    group.add(splitMesh);
    const deckGeo = createStructureGeometry(DECK_RIBBONS, rows);
    const deckMesh = new THREE.Mesh(deckGeo, materials.structureMat || materials.railMat);
    deckMesh.visible = false;
    deckMesh.frustumCulled = false;
    group.add(deckMesh);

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
      structureGeo,
      structureMesh,
      splitGeo,
      splitMesh,
      deckGeo,
      deckMesh,
      pitGeo,
      pitMesh
    };
  }

  /**
   * Spread the rows evenly, but put two of them right before and after every ramp lip
   * and both edges of a gap.
   * Otherwise the road slopes down over a whole row after the lip, or ends short of it.
   */
  _layRows(startS, spline) {
    const rows = this.rowsPerChunk;
    const len = this.segmentLength;
    for (let r = 0; r <= rows; r++) this.rowAt[r] = (r / rows) * len;
    if (startS + len < 120) return; // no features on the starting straight
    for (const zone of spline.featureZones) {
      if (zone.type !== 'ramp' && zone.type !== 'gap') continue;
      this._splitRowsNear(zone.endS, startS, spline.lapLength);
      if (zone.type === 'gap') this._splitRowsNear(zone.startS, startS, spline.lapLength);
    }
  }

  /** @param {number} edge  position in the lap */
  _splitRowsNear(edge, startS, lapLength) {
    const at = (((edge - startS) % lapLength) + lapLength) % lapLength;
    if (at < this.segmentLength) this._splitRowsAt(at);
    else if (at > lapLength - EDGE) this._splitRowsAt(0);
  }

  /** The edge of the gap around `s` that is closest to it. */
  _nearestEdge(s, spline) {
    const zone = spline.featureAhead('gap', s, 0);
    const at = s % spline.lapLength;
    return s + (at - zone.startS < zone.endS - at ? zone.startS : zone.endS) - at;
  }

  /** The first and last row stay where they are: the neighbouring chunks join on to them. */
  _splitRowsAt(at) {
    const rows = this.rowsPerChunk;
    if (at < EDGE) {
      this.rowAt[1] = EDGE;
      return;
    }
    const r = Math.max(1, Math.min(rows - 2, Math.round((at / this.segmentLength) * rows)));
    this.rowAt[r] = at - EDGE / 2;
    this.rowAt[r + 1] = at + EDGE / 2;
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

    const structureArr = chunk.structureGeo.attributes.position.array;
    const deckArr = chunk.deckGeo.attributes.position.array;
    const splitArr = chunk.splitGeo.attributes.position.array;
    const pitArr = chunk.pitGeo.attributes.position.array;

    let firstSplitRow = rows + 1;
    let lastSplitRow = -1;
    let hasPit = false;
    this._layRows(startS, spline);
    const roadNormals = chunk.roadGeo.attributes.normal.array;
    const splitNormals = chunk.splitGeo.attributes.normal.array;

    for (let r = 0; r <= rows; r++) {
      const s = startS + this.rowAt[r];
      const along = 1 - this.rowAt[r] / len;
      spline.evaluateFrame(s, _frame);
      const gap = _frame.gap;
      if (gap > 0) spline.evaluateFrame(this._nearestEdge(s, spline), _frame);
      // An open circuit has no course before the line: carry on straight, so the first car does not stand on the edge.
      if (s < 0 && !spline.closedLoop) _frame.position.addScaledVector(_frame.tangent, s);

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
      if (gap > 0) {
        _vLeft.copy(_vCenter);
        _vRight.copy(_vCenter);
      }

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

      writeNormals(roadNormals, r * 3, 3, _frame, _frame.rampSlope);
      writeNormals(splitNormals, r * 2, 2, _frame, _frame.splitSlope);
      writeCourse(chunk.roadGeo.attributes.aCourse.array, r * 3, 3, _frame, s);
      writeCourse(chunk.splitGeo.attributes.aCourse.array, r * 2, 2, _frame, s);
      for (let v = 0; v < 3; v++) chunk.roadGeo.attributes.uv.array[(r * 3 + v) * 2 + 1] = along;

      if (gap > 0) collapseStructureRow(structureArr, ROAD_RIBBONS, rows, r, _vCenter);
      else writeStructureRow(structureArr, ROAD_RIBBONS, rows, r, _frame, halfW, rampY);
      writeStructureRow(deckArr, DECK_RIBBONS, rows, r, _frame, CONFIG.PHYSICS.SKYWAY_HALF_WIDTH, rampY + _frame.splitUpperY);

      // The strips below have widthSegments=1 -> 2 vertices per row
      const stripBase = r * 2 * 3;

      // Upper Split-Route Skyway Deck (elevated by splitUpperY in center-top)
      const splitY = _frame.splitUpperY;
      const splitHalfW = CONFIG.PHYSICS.SKYWAY_HALF_WIDTH;
      splitArr[stripBase] = _vCenter.x - _frame.binormal.x * splitHalfW + _frame.normal.x * splitY;
      splitArr[stripBase + 1] = _vCenter.y - _frame.binormal.y * splitHalfW + _frame.normal.y * splitY;
      splitArr[stripBase + 2] = _vCenter.z - _frame.binormal.z * splitHalfW + _frame.normal.z * splitY;

      splitArr[stripBase + 3] = _vCenter.x + _frame.binormal.x * splitHalfW + _frame.normal.x * splitY;
      splitArr[stripBase + 4] = _vCenter.y + _frame.binormal.y * splitHalfW + _frame.normal.y * splitY;
      splitArr[stripBase + 5] = _vCenter.z + _frame.binormal.z * splitHalfW + _frame.normal.z * splitY;

      // Pit-Lane Repair Shoulder Strip
      const pitSide = _frame.pitLaneSide || 1;
      const pitCenterOffset = pitSide * (halfW - 2.4);
      pitArr[stripBase] = _vCenter.x + _frame.binormal.x * (pitCenterOffset - 1.8);
      pitArr[stripBase + 1] = _vCenter.y + 0.06;
      pitArr[stripBase + 2] = _vCenter.z + _frame.binormal.z * (pitCenterOffset - 1.8);

      pitArr[stripBase + 3] = _vCenter.x + _frame.binormal.x * (pitCenterOffset + 1.8);
      pitArr[stripBase + 4] = _vCenter.y + 0.06;
      pitArr[stripBase + 5] = _vCenter.z + _frame.binormal.z * (pitCenterOffset + 1.8);
    }

    roadPosAttr.needsUpdate = true;
    chunk.roadGeo.attributes.normal.needsUpdate = true;
    chunk.roadGeo.attributes.uv.needsUpdate = true;
    chunk.roadGeo.attributes.aCourse.needsUpdate = true;

    chunk.structureGeo.attributes.position.needsUpdate = true;

    chunk.splitMesh.visible = chunk.deckMesh.visible = lastSplitRow >= 0;
    if (chunk.splitMesh.visible) {
      // Include the two joins but skip flat quads coincident with the lower road.
      // Each strip of the indexed plane uses two triangles (six indices).
      const first = Math.max(0, firstSplitRow - 1);
      const end = Math.min(rows, lastSplitRow + 1);
      chunk.splitGeo.setDrawRange(first * 6, (end - first) * 6);
      const perRow = DECK_RIBBONS.length * 6;
      chunk.deckGeo.setDrawRange(first * perRow, (end - first) * perRow);
      chunk.deckGeo.attributes.position.needsUpdate = true;
      chunk.splitGeo.attributes.position.needsUpdate = true;
      chunk.splitGeo.attributes.normal.needsUpdate = true;
      chunk.splitGeo.attributes.aCourse.needsUpdate = true;
    }

    chunk.pitMesh.visible = hasPit;
    if (hasPit) {
      chunk.pitGeo.attributes.position.needsUpdate = true;
    }
  }
}
