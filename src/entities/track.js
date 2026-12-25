/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Continuous 3D Spline Track, Megacity & Weather Orchestrator
 * GEMINI.md §1.1, §1.2 & §3.1 Standard:
 * - Streams continuous deformed 3D spline ribbon chunks (`SplineRibbonBuilder`)
 * - Streams instanced cyberpunk skyscrapers & holographic billboards (`MegacityInstancer`)
 * - Drives biome weather particles (`weatherSystem`) and smooth 2.5s atmosphere color lerping
 * - Preserves 100% compatibility with `getTrackTransform(z)` and `setSector(index)`
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { renderEngine } from '../graphics/renderer.js';
import { trackSpline, createTrackFrame } from '../math/spline3d.js';
import { SplineRibbonBuilder } from '../track/splineRibbonBuilder.js';
import { createStructureMaterial } from '../track/roadStructure.js';
import { createRoadMaterial, roadLights } from '../track/roadSurface.js';
import { TrackProps } from '../track/trackProps.js';
import { MegacityInstancer } from '../track/megacityInstancer.js';
import { getCircuitByIndex } from '../track/circuitRegistry.js';
import { weatherSystem } from '../graphics/weatherSystem.js';
import { atmosphere, useCityHaze, canvasTexture, setAtmosphereTarget, lerpAtmosphereTo } from '../track/atmosphere.js';
import { createSkyBackdrop } from '../track/skyBackdrop.js';
import { createLowerCity, ROAD_ABOVE_GROUND } from '../track/lowerCity.js';
import { eventBus, Events } from '../core/eventBus.js';

// Pre-allocated module scratch objects (§1.2 Zero Hot-Path Allocation)
const _defaultTrackTransform = { x: 0, y: 0, deckHeight: 0, gap: 0, pitch: 0, yaw: 0, roll: 0 };
const _evalFrame = createTrackFrame();
const _colorTargetLine = new THREE.Color();
const _colorTargetFog = new THREE.Color();
const _colorTargetSky = new THREE.Color();
const _colorTargetAmbient = new THREE.Color();
const _colorTargetSun = new THREE.Color();

/** Whether no ramp, bridge or gap is close to `s`. */
function isPlainRoad(zones, s, lapLength) {
  const at = s % lapLength;
  return zones.every((zone) => (zone.type !== 'ramp' && zone.type !== 'split' && zone.type !== 'gap') ||
    zone.endS < at - 20 || zone.startS > at + 90);
}

/** Face of the signs ahead of a gap. The sign's posts use its plain left edge. */
function createGapSignTexture() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#1a0d00';
  ctx.fillRect(0, 0, 256, 64);
  ctx.strokeStyle = ctx.fillStyle = '#ff9900';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 4, 244, 56);
  ctx.font = 'bold 40px Orbitron, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('JUMP', 130, 46);
  ctx.lineWidth = 7;
  for (const x of [38, 222]) {
    ctx.beginPath();
    ctx.moveTo(x - 13, 40);
    ctx.lineTo(x, 22);
    ctx.lineTo(x + 13, 40);
    ctx.stroke();
  }
  return new THREE.CanvasTexture(canvas);
}

/** Repair strip: a bright border and plus signs on a tinted floor. */
function createPitTexture() {
  const texture = canvasTexture(64, 128, (ctx) => {
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(0, 0, 64, 128);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 5, 128);
    ctx.fillRect(59, 0, 5, 128);
    ctx.fillRect(27, 44, 10, 40);
    ctx.fillRect(16, 58, 32, 12);
  });
  if (texture) {
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(1, 6);
    texture.anisotropy = 4;
  }
  return texture;
}

export class TrackManager {
  constructor() {
    this.root = new THREE.Group();
    this.chunks = [];
    this.segments = []; // Alias for backward compatibility

    this.segmentLength = CONFIG.PHYSICS.TRACK_SEGMENT_LENGTH;
    this.totalSegments = CONFIG.PHYSICS.VISIBLE_SEGMENTS;
    this.trackWidth = CONFIG.PHYSICS.MAX_LANE_X * 2 + 4;

    this.currentSectorIndex = 0;
    this.targetPalette = CONFIG.PROGRESSION.SECTOR_PALETTES[0];
    this.currentPalette = { ...this.targetPalette };

    _colorTargetLine.setHex(this.targetPalette.trackLine);
    _colorTargetFog.setHex(this.targetPalette.fog);
    _colorTargetSky.setHex(this.targetPalette.skyTop);
    _colorTargetAmbient.setHex(this.targetPalette.ambient);
    _colorTargetSun.setHex(this.targetPalette.sun);

    this.ribbonBuilder = new SplineRibbonBuilder(CONFIG.PHYSICS.SPLINE_SUBDIVISIONS || 12);
    this.megacity = new MegacityInstancer();
    this.spline = trackSpline;

    // Shared Materials
    this.roadMaterial = null;
    this.structureMaterial = null;
    this.splitMaterial = null;
    this.pitMaterial = null;
    this.rampMaterial = null;

    this.spline.configureCircuit(0, this.targetPalette, getCircuitByIndex(0).featureZones);
    this._initMaterials();
    this._buildContinuousChunks();
    this.megacity.init(this.spline);
    this.root.add(this.megacity.root);
    this.root.add(weatherSystem.root);
    this.lowerCity = createLowerCity();
    this.sky = createSkyBackdrop();
    this.root.add(this.lowerCity, this.sky);

    // Reuse a single plinth for every car. Its top meets the tires at rest.
    this.showroom = new THREE.Group();
    const platform = new THREE.Mesh(
      new THREE.CylinderGeometry(3.65, 3.85, 0.32, 96),
      new THREE.MeshStandardMaterial({ color: 0x142439, roughness: 0.39, metalness: 0.58 })
    );
    platform.position.y = -0.08;
    this.showroom.add(platform);
    for (const radius of [3.25, 3.56]) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(radius, radius + (radius > 3.5 ? 0.045 : 0.012), 96),
        new THREE.MeshBasicMaterial({ color: 0x44f4df })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.085;
      this.showroom.add(ring);
    }
    this.showroom.visible = false;
    this.root.add(this.showroom);
  }

  setShowroom(active) {
    this.showroom.visible = active;
    for (const chunk of this.chunks) chunk.group.visible = !active;
    this.props.root.visible = !active;
  }

  /**
   * Evaluate continuous 3D track transform at world coordinate `z` (where forward is `-z`).
   * `deckHeight` is how far the skyway is above the road there (0: no skyway),
   * `gap` the progress across a gap in the road (0: none).
   * Zero hot-path allocation.
   */
  getTrackTransform(z, out = _defaultTrackTransform) {
    const s = Math.max(0, -z);
    this.spline.evaluateFrame(s, _evalFrame);
    out.x = _evalFrame.position.x;
    out.y = _evalFrame.position.y + _evalFrame.rampHeight;
    out.pitch = _evalFrame.pitch + _evalFrame.rampSlope * 0.45;
    out.deckHeight = _evalFrame.splitUpperY;
    out.gap = _evalFrame.gap;
    out.yaw = _evalFrame.yaw;
    out.roll = _evalFrame.roll;
    return out;
  }

  /**
   * Evaluate full Frenet-Serret spline frame at longitudinal distance `s`.
   */
  getSplineFrame(s, outFrame = _evalFrame) {
    return this.spline.evaluateFrame(s, outFrame);
  }

  _initMaterials() {
    this.roadMaterial = createRoadMaterial(this.currentPalette.trackLine, this.trackWidth);

    /** Slab, guardrails and supports. Its colour is the circuit's neon. */
    this.structureMaterial = createStructureMaterial(this.currentPalette.trackLine);

    this.splitMaterial = createRoadMaterial(0x00ff88, CONFIG.PHYSICS.SKYWAY_HALF_WIDTH * 2, { deck: true });

    this.pitMaterial = useCityHaze(new THREE.MeshBasicMaterial({
      color: 0x00ff88,
      map: createPitTexture(),
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide
    }));

    this.rampMaterial = useCityHaze(new THREE.MeshBasicMaterial({ color: 0xff9900 }), 'warning', 0.5);
  }

  _buildContinuousChunks() {
    const mats = {
      roadMat: this.roadMaterial,
      structureMat: this.structureMaterial,
      splitMat: this.splitMaterial,
      pitMat: this.pitMaterial
    };
    this.props = new TrackProps(this.totalSegments, {
      rampMat: this.rampMaterial,
      signMat: useCityHaze(new THREE.MeshBasicMaterial({ map: createGapSignTexture() }), 'warning', 0.5),
      structureMat: this.structureMaterial
    });
    this.root.add(this.props.root);

    for (let i = 0; i < this.totalSegments; i++) {
      const chunk = this.ribbonBuilder.createDeformableChunk(mats);
      this.root.add(chunk.group);
      this.chunks.push(chunk);
      this.segments.push(chunk.group);
      this._placeChunk(i, i * this.segmentLength);
    }
  }

  /** Lay chunk `i`, and everything standing along it, from `startS` on. */
  _placeChunk(i, startS) {
    this.ribbonBuilder.deformChunk(this.chunks[i], startS, this.spline);
    this.props.placeChunk(i, startS, this.segmentLength, this.spline);
  }

  /**
   * Switch active circuit/sector palette, spline profile, feature schedule, and weather.
   * @param {number} sectorIndex
   * @param {boolean} [rebuildImmediately=false]
   */
  setSector(sectorIndex, rebuildImmediately = false) {
    const palettes = CONFIG.PROGRESSION.SECTOR_PALETTES;
    const safeIdx = ((sectorIndex % palettes.length) + palettes.length) % palettes.length;
    this.currentSectorIndex = safeIdx;
    this.targetPalette = palettes[safeIdx];

    _colorTargetLine.setHex(this.targetPalette.trackLine);
    _colorTargetFog.setHex(this.targetPalette.fog);
    _colorTargetSky.setHex(this.targetPalette.skyTop);
    _colorTargetAmbient.setHex(this.targetPalette.ambient);
    _colorTargetSun.setHex(this.targetPalette.sun);

    setAtmosphereTarget(this.targetPalette.look);
    atmosphere.uGroundY.value = -ROAD_ABOVE_GROUND;

    const circuitDef = getCircuitByIndex(safeIdx);
    this.spline.clearCustomTrack();
    this.spline.configureCircuit(safeIdx, this.targetPalette, circuitDef.featureZones);
    weatherSystem.setWeather(this.targetPalette.weather);

    this.roadMaterial.uniforms.uWet.value = this.targetPalette.wetness ?? 0.5;

    if (rebuildImmediately) {
      this.resetChunksAt(0);
    } else {
      // Mid-run: the car follows the new course from now on, so the road in view has to as well.
      for (let i = 0; i < this.chunks.length; i++) this._placeChunk(i, this.chunks[i].startS);
      this.megacity.realign(this.spline);
    }

    eventBus.emit(Events.CIRCUIT_CHANGED, safeIdx, circuitDef.id);
  }

  /**
   * Load an editor track: its palette and weather, the custom spline (closed loops wrap,
   * one lap = one loop) and freshly deformed road chunks from the start line.
   * @param {import('../editor/trackSchema.js').TrackDef} def  sanitized
   * @param {{ points: Array<{x: number, y: number, z: number, bank?: number}>, closed: boolean, bankGain?: number, featureZones?: Array<object> }} splineTrack
   * @param {string} trackId
   */
  setCustomTrack(def, splineTrack, trackId) {
    const palettes = CONFIG.PROGRESSION.SECTOR_PALETTES;
    const idx = ((def.paletteId % palettes.length) + palettes.length) % palettes.length;
    this.currentSectorIndex = idx;
    this.targetPalette = palettes[idx];
    _colorTargetLine.setHex(this.targetPalette.trackLine);
    _colorTargetFog.setHex(this.targetPalette.fog);
    _colorTargetSky.setHex(this.targetPalette.skyTop);
    _colorTargetAmbient.setHex(this.targetPalette.ambient);
    _colorTargetSun.setHex(this.targetPalette.sun);

    setAtmosphereTarget(this.targetPalette.look);

    this.spline.applyCustomTrack(splineTrack);
    let lowest = 0;
    for (const p of this.spline.controlPoints) lowest = Math.min(lowest, p.y);
    atmosphere.uGroundY.value = lowest - ROAD_ABOVE_GROUND;
    weatherSystem.setWeather(def.weather || this.targetPalette.weather);
    this.roadMaterial.uniforms.uWet.value = this.targetPalette.wetness ?? 0.5;
    this.resetChunksAt(0);
    eventBus.emit(Events.CIRCUIT_CHANGED, idx, trackId);
  }

  /**
   * Change the circuit during a run, once both have plain road around the car: nobody should
   * lose the bridge they are on, or find a gap under the wheels.
   * @param {number} sectorIndex
   * @param {number} s position of the car
   * @returns {boolean} whether it has changed
   */
  trySwitchSector(sectorIndex, s) {
    const L = this.spline.lapLength;
    const next = getCircuitByIndex(sectorIndex).featureZones;
    if (!isPlainRoad(this.spline.featureZones, s, L) || !isPlainRoad(next, s, L)) return false;
    this.setSector(sectorIndex);
    return true;
  }

  resetChunksAt(playerS = 0) {
    // At the start line one chunk lies behind the car, under the camera.
    const alignedStart = playerS < this.segmentLength ? -this.segmentLength : Math.floor(playerS / this.segmentLength) * this.segmentLength;
    for (let i = 0; i < this.chunks.length; i++) {
      this._placeChunk(i, alignedStart + i * this.segmentLength);
    }
    this.megacity.reset(this.spline);
  }

  /**
   * @param {number} playerZ
   * @param {number} dt
   * @param {number} [playerX]
   * @param {number} [playerY]
   * @param {number} [trackS] player arc position; required on custom loops where z != -s
   */
  update(playerZ, dt, playerX = 0, playerY = 0.5, trackS = undefined) {
    const playerS = trackS !== undefined ? Math.max(0, trackS) : Math.max(0, -playerZ);

    // If player reset back to start (s near 0 while chunks are far ahead), snap chunks cleanly
    let minChunkS = Infinity;
    let maxChunkS = -Infinity;
    for (let i = 0; i < this.chunks.length; i++) {
      if (this.chunks[i].startS < minChunkS) minChunkS = this.chunks[i].startS;
      if (this.chunks[i].startS > maxChunkS) maxChunkS = this.chunks[i].startS;
    }
    if (playerS + this.segmentLength * 2 < minChunkS) {
      this.resetChunksAt(playerS);
    } else {
      // 1. Recycle continuous deformed ribbon chunks ahead of player (§1.2)
      for (let i = 0; i < this.chunks.length; i++) {
        const chunk = this.chunks[i];
        if (chunk.endS < playerS - this.segmentLength * 0.5) {
          maxChunkS += this.segmentLength;
          this._placeChunk(i, maxChunkS);
        }
      }
    }

    // 2. Stream Instanced Megacity Towers & Holographic Billboards
    this.megacity.update(playerS, this.spline);

    // 3. Update Biome Weather Particles
    weatherSystem.update(dt);

    // 4. Clock and lightning of the scenery
    atmosphere.uTime.value = (atmosphere.uTime.value + dt) % 3600;
    atmosphere.uFlash.value = renderEngine.lightningIntensity;
    const lamp = renderEngine.playerLight; // follows the car
    if (lamp) {
      roadLights.uCar.value.copy(lamp.position);
      roadLights.uCarGlow.value.copy(lamp.color).multiplyScalar(lamp.intensity);
    }

    // 5. Smooth Biome Palette & Atmosphere Transition over ~2.5s (§3.1) - Zero Allocation
    const lerpFactor = 1 - Math.exp(-0.9 * dt);
    if (this.structureMaterial) {
      this.structureMaterial.color.lerp(_colorTargetLine, lerpFactor);
    }
    if (this.roadMaterial) {
      this.roadMaterial.uniforms.uLine.value.lerp(_colorTargetLine, lerpFactor);
    }
    lerpAtmosphereTo(lerpFactor);
    renderEngine.lerpAtmosphere(
      _colorTargetFog,
      _colorTargetSky,
      _colorTargetAmbient,
      _colorTargetSun,
      lerpFactor
    );
  }
}

export const trackManager = new TrackManager();
