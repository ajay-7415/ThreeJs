// @ts-check
/**
 * CYBERDRIVE 2099 — Objects standing along the road, one InstancedMesh (one draw call) per kind.
 * Every road chunk owns a fixed range of instances and rewrites it when the chunk is recycled,
 * so nothing is allocated while driving.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../config/constants.js';
import { createTrackFrame } from '../math/spline3d.js';
import { PAINT, ROAD_THICKNESS, paintedParts, box } from './roadStructure.js';

const ARCHES_PER_CHUNK = 3;
/** Every third chunk outside tunnels still gets one arch. */
const LONE_ARCH_EVERY = 3;

/** Pillars reach the ground of the city even from the highest crest of the road. */
const PIER_BOTTOM = -52;

/** A pair of road pillars with their crossbeam; the origin is on the road. */
function createPierGeometry() {
  const parts = [box([0, -ROAD_THICKNESS - 0.6, 0], [26, 1.2, 2], PAINT.concrete)];
  for (const x of [-9.5, 9.5]) {
    const top = -ROAD_THICKNESS - 1.2;
    parts.push(box([x, (top + PIER_BOTTOM) / 2, 0], [1.8, top - PIER_BOTTOM, 1.8], PAINT.dark));
    parts.push(box([x, top - 0.5, 0], [2, 0.14, 2], PAINT.neon));
  }
  return paintedParts(parts);
}

/** Dark hoop over the road with a line of light on each face; one half in each neon colour. @param {number} radius */
function createArchGeometry(radius) {
  const parts = [{ geometry: new THREE.TorusGeometry(radius + 0.1, 0.55, 4, 18, Math.PI), paint: PAINT.dark }];
  for (const [start, paint] of /** @type {const} */ ([[0, PAINT.neon2], [Math.PI / 2, PAINT.neon]])) {
    parts.push({ geometry: new THREE.TorusGeometry(radius - 0.4, 0.16, 3, 9, Math.PI / 2).rotateZ(start), paint });
  }
  return paintedParts(parts);
}

/** Portals carry the skyway from above, so nothing stands in the way under or beside the deck. */
const PORTALS_PER_CHUNK = 2;
const PORTAL_HEIGHT = 9;
const PORTAL_HALF_WIDTH = 20.8;
/** Below this deck height the skyway is still a ramp resting on the road. */
const PORTAL_MIN_DECK = 2.5;

/** Beam with lamps and the cables down to both sides of the deck; the origin is on the deck. */
function createPortalGeometry() {
  const parts = [
    box([0, PORTAL_HEIGHT, 0], [PORTAL_HALF_WIDTH * 2 + 1.6, 0.9, 1.4], PAINT.concrete),
    box([0, PORTAL_HEIGHT - 0.5, 0], [PORTAL_HALF_WIDTH * 1.7, 0.14, 0.7], PAINT.accent)
  ];
  const foot = CONFIG.PHYSICS.SKYWAY_HALF_WIDTH + 0.4;
  const spread = 5;
  for (const side of [-1, 1]) {
    const cable = box([0, 0, 0], [0.12, Math.hypot(spread, PORTAL_HEIGHT), 0.12], PAINT.accentGlow);
    cable.geometry.rotateZ(-side * Math.atan2(spread, PORTAL_HEIGHT)).translate(side * (foot + spread / 2), PORTAL_HEIGHT / 2, 0);
    parts.push(cable);
  }
  return paintedParts(parts);
}

/** One leg of a portal; the origin is at its top. */
function createPortalLegGeometry() {
  return paintedParts([
    box([0, -34, 0], [1.6, 70, 1.6], PAINT.concrete),
    box([0, 1.1, 0], [0.5, 0.4, 0.5], PAINT.accent),
    box([0, -PORTAL_HEIGHT + 1, 0], [1.75, 0.2, 1.75], PAINT.accent)
  ]);
}

/** Warnings ahead of a gap: arrows on the road, then a sign above it (distances from the edge, m). */
const GAP_ARROWS = [14, 28, 42, 56, 70, 84, 98];
const GAP_SIGNS = [55, 130];
const ARROWS_PER_CHUNK = 4;
const SIGN_HEIGHT = 8.5;

/** An arrow as wide as a lane, lying on the road and pointing down it. */
function createArrowGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-7, -2);
  shape.lineTo(0, 2);
  shape.lineTo(7, -2);
  shape.lineTo(7, -3.6);
  shape.lineTo(0, 0.4);
  shape.lineTo(-7, -3.6);
  return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
}

/** Board across the road on two posts; the origin is on the road. */
function createSignGeometry() {
  const board = new THREE.PlaneGeometry(16, 4).translate(0, SIGN_HEIGHT + 2, 0);
  const parts = [board.toNonIndexed()];
  board.dispose();
  for (const [x, y, w, h] of [[-17.6, 5, 0.5, 12], [17.6, 5, 0.5, 12], [0, SIGN_HEIGHT + 4.2, 35.6, 0.4]]) {
    const beam = new THREE.PlaneGeometry(w, h).translate(x, y, -0.05).toNonIndexed();
    const uv = beam.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.036, 0.5); // the orange frame of the texture
    parts.push(beam);
  }
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

const _frame = createTrackFrame();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _one = new THREE.Vector3(1, 1, 1);
const _mat = new THREE.Matrix4();
const _hidden = new THREE.Matrix4().makeScale(0, 0, 0);

export class TrackProps {
  /**
   * @param {number} chunkCount
   * @param {{ rampMat: THREE.Material, signMat: THREE.Material, structureMat: THREE.Material }} materials
   */
  constructor(chunkCount, materials) {
    const width = CONFIG.PHYSICS.MAX_LANE_X * 2 + 4;
    this.root = new THREE.Group();
    this.arches = this._addKind(createArchGeometry(width * 0.52), materials.structureMat, chunkCount * ARCHES_PER_CHUNK);
    this.rampGates = this._addKind(new THREE.BoxGeometry(width * 0.85, 0.35, 2.2), materials.rampMat, chunkCount);
    this.gapEdges = this._addKind(new THREE.BoxGeometry(width, 0.3, 0.4), materials.rampMat, chunkCount * 2);
    this.gapArrows = this._addKind(createArrowGeometry(), materials.rampMat, chunkCount * ARROWS_PER_CHUNK);
    this.gapSigns = this._addKind(createSignGeometry(), materials.signMat, chunkCount);
    this.piers = this._addKind(createPierGeometry(), materials.structureMat, chunkCount);
    this.portals = this._addKind(createPortalGeometry(), materials.structureMat, chunkCount * PORTALS_PER_CHUNK);
    this.portalLegs = this._addKind(createPortalLegGeometry(), materials.structureMat, chunkCount * PORTALS_PER_CHUNK * 2);
  }

  /**
   * @param {THREE.BufferGeometry} geometry
   * @param {THREE.Material} material
   * @param {number} count
   */
  _addKind(geometry, material, count) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.frustumCulled = false; // spread over the whole visible road
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, _hidden);
    mesh.visible = false;
    mesh.userData.shown = new Uint8Array(count);
    mesh.userData.total = 0;
    this.root.add(mesh);
    return mesh;
  }

  /**
   * Put the instances of one chunk in place.
   * @param {number} slot  index of the chunk
   * @param {number} startS
   * @param {number} length
   * @param {import('../math/spline3d.js').FrenetTrackSpline} spline
   */
  placeChunk(slot, startS, length, spline) {
    for (let a = 0; a < ARCHES_PER_CHUNK; a++) {
      spline.evaluateFrame(startS + (a / ARCHES_PER_CHUNK) * length, _frame);
      const show = _frame.tunnelFactor > 0.1 || (a === 0 && Math.floor(startS / length) % LONE_ARCH_EVERY === 0);
      this._put(this.arches, slot * ARCHES_PER_CHUNK + a, show, _frame.rampHeight);
    }

    const ramp = this._zoneEndingIn('ramp', startS, length, spline);
    if (ramp) spline.evaluateFrame(startS + ramp.at - 0.01, _frame); // beyond the lip the ramp is gone
    this._put(this.rampGates, slot, ramp !== null, _frame.rampHeight + 0.18);

    this._placeGapWarnings(slot, startS, length, spline);

    spline.evaluateFrame(startS + length / 2, _frame);
    this._putUpright(this.piers, slot, _frame.gap === 0, 0);

    for (let p = 0; p < PORTALS_PER_CHUNK; p++) {
      spline.evaluateFrame(startS + ((p + 0.5) / PORTALS_PER_CHUNK) * length, _frame);
      const deck = _frame.splitUpperY;
      const show = deck > PORTAL_MIN_DECK;
      const index = slot * PORTALS_PER_CHUNK + p;
      this._put(this.portals, index, show, deck);
      for (let side = 0; side < 2; side++) {
        _frame.position.addScaledVector(_frame.binormal, side === 0 ? -PORTAL_HALF_WIDTH : PORTAL_HALF_WIDTH * 2);
        this._putUpright(this.portalLegs, index * 2 + side, show, deck + PORTAL_HEIGHT);
      }
    }
  }

  /** @param {number} slot @param {number} startS @param {number} length @param {import('../math/spline3d.js').FrenetTrackSpline} spline */
  _placeGapWarnings(slot, startS, length, spline) {
    for (let i = 0; i < 2; i++) this._put(this.gapEdges, slot * 2 + i, false, 0);
    for (let i = 0; i < ARROWS_PER_CHUNK; i++) this._put(this.gapArrows, slot * ARROWS_PER_CHUNK + i, false, 0);
    this._put(this.gapSigns, slot, false, 0);

    let arrows = 0;
    for (const zone of spline.featureZones) {
      if (zone.type !== 'gap') continue;
      for (let i = 0; i < 2; i++) {
        // level with the road; the face stands out from the end of the slab, or the two flicker
        if (this._seek(i === 0 ? zone.startS - 0.14 : zone.endS + 0.14, startS, length, spline)) this._put(this.gapEdges, slot * 2 + i, true, -0.11);
      }
      for (const distance of GAP_ARROWS) {
        if (arrows < ARROWS_PER_CHUNK && this._seek(zone.startS - distance, startS, length, spline)) {
          this._put(this.gapArrows, slot * ARROWS_PER_CHUNK + arrows++, true, 0.05);
        }
      }
      for (const distance of GAP_SIGNS) {
        if (this._seek(zone.startS - distance, startS, length, spline)) this._put(this.gapSigns, slot, true, _frame.splitUpperY); // clear of the skyway
      }
    }
  }

  /** Move `_frame` to a place in the lap if this stretch of road contains it. @param {number} place @param {number} startS @param {number} length @param {import('../math/spline3d.js').FrenetTrackSpline} spline */
  _seek(place, startS, length, spline) {
    const L = spline.lapLength;
    const at = (((place - startS) % L) + L) % L;
    if (at >= length || startS + at < 120) return false;
    spline.evaluateFrame(startS + at, _frame);
    return true;
  }

  /** Like _put, but upright whatever the slope and banking of the road. @param {THREE.InstancedMesh} mesh @param {number} index @param {boolean} show @param {number} height */
  _putUpright(mesh, index, show, height) {
    _frame.pitch = _frame.roll = 0;
    this._put(mesh, index, show, height);
  }

  /** @param {THREE.InstancedMesh} mesh @param {number} index @param {boolean} show @param {number} height above the road at `_frame` */
  _put(mesh, index, show, height) {
    if (show) {
      _pos.copy(_frame.position).addScaledVector(_frame.normal, height);
      _quat.setFromEuler(_euler.set(_frame.pitch, _frame.yaw, _frame.roll));
      mesh.setMatrixAt(index, _mat.compose(_pos, _quat, _one));
    } else {
      mesh.setMatrixAt(index, _hidden);
    }
    mesh.instanceMatrix.needsUpdate = true;
    const { shown } = mesh.userData;
    mesh.userData.total += Number(show) - shown[index];
    shown[index] = Number(show);
    mesh.visible = mesh.userData.total > 0; // no draw call for a kind that is nowhere in sight
  }

  /**
   * @param {string} type
   * @param {number} startS
   * @param {number} length
   * @param {import('../math/spline3d.js').FrenetTrackSpline} spline
   * @returns {{ zone: any, at: number }|null} the zone that ends in this stretch, and where
   */
  _zoneEndingIn(type, startS, length, spline) {
    if (startS + length < 120) return null; // no features on the starting straight
    for (const zone of spline.featureZones) {
      if (zone.type !== type) continue;
      const at = (((zone.endS - startS) % spline.lapLength) + spline.lapLength) % spline.lapLength;
      if (at < length) return { zone, at };
    }
    return null;
  }
}
