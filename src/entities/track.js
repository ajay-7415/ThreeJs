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
import { TrackProps } from '../track/trackProps.js';
import { MegacityInstancer } from '../track/megacityInstancer.js';
import { getCircuitByIndex } from '../track/circuitRegistry.js';
import { weatherSystem } from '../graphics/weatherSystem.js';
import { eventBus, Events } from '../core/eventBus.js';

// Pre-allocated module scratch objects (§1.2 Zero Hot-Path Allocation)
const _defaultTrackTransform = { x: 0, y: 0, deckHeight: 0, gap: 0, pitch: 0, yaw: 0, roll: 0 };
const _segTrackTransform = { x: 0, y: 0, deckHeight: 0, gap: 0, pitch: 0, yaw: 0, roll: 0 };
const _evalFrame = createTrackFrame();
const _colorTargetLine = new THREE.Color();
const _colorTargetFog = new THREE.Color();
const _colorTargetSky = new THREE.Color();
const _colorTargetAmbient = new THREE.Color();
const _colorTargetSun = new THREE.Color();
const _colorTargetHazard = new THREE.Color();

// Custom GLSL Synthwave Retro Horizon Sun Shader (§3.1 Multi-layer cheap backdrop)
const SynthSunShader = {
  uniforms: {
    uTime: { value: 0 },
    uColorTop: { value: new THREE.Color(0x00ffff) },
    uColorBottom: { value: new THREE.Color(0xff007f) }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform float uTime;
    uniform vec3 uColorTop;
    uniform vec3 uColorBottom;
    varying vec2 vUv;

    void main() {
      vec2 centered = vUv * 2.0 - 1.0;
      float dist = length(centered);
      if (dist > 1.0) discard;

      vec3 col = mix(uColorBottom, uColorTop, vUv.y);

      float scanRegion = smoothstep(0.58, 0.05, vUv.y);
      float stripePhase = fract(vUv.y * 16.0 - uTime * 0.35);
      float threshold = mix(0.0, 0.55, scanRegion);
      float stripeMask = step(threshold, stripePhase);

      float edgeSoft = smoothstep(1.0, 0.92, dist);
      gl_FragColor = vec4(col, stripeMask * edgeSoft * 0.9);
    }
  `
};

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

/** Markings of the skyway: a dark deck with edge lines and arrows, unlike the lanes of the road. */
function createDeckTexture() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#060a0c';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(3, 0, 4, 128);
  ctx.fillRect(121, 0, 4, 128);
  ctx.globalAlpha = 0.25;
  ctx.fillRect(0, 0, 128, 2); // joint between deck plates
  ctx.globalAlpha = 0.8;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(44, 48); // the top of the picture is the near end
  ctx.lineTo(64, 84);
  ctx.lineTo(84, 48);
  ctx.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1, 4);
  return texture;
}

export class TrackManager {
  constructor() {
    this.root = new THREE.Group();
    this.chunks = [];
    this.segments = []; // Alias for backward compatibility
    this.starfield = null;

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
    _colorTargetHazard.setHex(this.targetPalette.hazard);

    this.ribbonBuilder = new SplineRibbonBuilder(CONFIG.PHYSICS.SPLINE_SUBDIVISIONS || 12);
    this.megacity = new MegacityInstancer();
    this.spline = trackSpline;

    // Shared Materials
    this.roadMaterial = null;
    this.structureMaterial = null;
    this.archMaterial = null;
    this.splitMaterial = null;
    this.pitMaterial = null;
    this.rampMaterial = null;
    this.windowMaterial = null;

    this.spline.configureCircuit(0, this.targetPalette, getCircuitByIndex(0).featureZones);
    this._initMaterials();
    this._buildContinuousChunks();
    this.megacity.init(this.windowMaterial, this.currentPalette.trackLine, this.spline);
    this.root.add(this.megacity.root);
    this.root.add(weatherSystem.root);
    this._buildStarfield();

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
    this.starfield.material.opacity = active ? 0.16 : 0.75;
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
    const hasDom = typeof document !== 'undefined';
    let roadTex = null;
    let winTexture = null;

    if (hasDom) {
      const roadCanvas = document.createElement('canvas');
      roadCanvas.width = 256;
      roadCanvas.height = 256;
      const rCtx = roadCanvas.getContext('2d');
      if (rCtx) {
        rCtx.fillStyle = '#000000';
        rCtx.fillRect(0, 0, 256, 256);

        // Transverse cyber-grid lines
        rCtx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        rCtx.lineWidth = 2;
        for (let y = 0; y < 256; y += 32) {
          rCtx.beginPath();
          rCtx.moveTo(0, y);
          rCtx.lineTo(256, y);
          rCtx.stroke();
        }

        // Glowing Outer Track Edge Strips
        rCtx.fillStyle = '#ffffff';
        rCtx.fillRect(6, 0, 5, 256);
        rCtx.fillRect(245, 0, 5, 256);

        // Dashed 3-Lane Dividers
        rCtx.fillStyle = 'rgba(255, 255, 255, 0.78)';
        for (let y = 12; y < 256; y += 64) {
          rCtx.fillRect(84, y, 3, 36);
          rCtx.fillRect(169, y, 3, 36);
        }

        // Center Speed Chevrons
        rCtx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
        rCtx.lineWidth = 3;
        for (let y = 32; y < 256; y += 128) {
          rCtx.beginPath();
          rCtx.moveTo(112, y); // the top of the picture is the near end
          rCtx.lineTo(128, y + 18);
          rCtx.lineTo(144, y);
          rCtx.stroke();
        }

        roadTex = new THREE.CanvasTexture(roadCanvas);
        roadTex.wrapS = THREE.RepeatWrapping;
        roadTex.wrapT = THREE.RepeatWrapping;
        roadTex.repeat.set(1, 2);
      }

      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 128;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#060810';
        ctx.fillRect(0, 0, 64, 128);
        ctx.fillStyle = '#ffffff';
        for (let y = 4; y < 128; y += 8) {
          for (let x = 4; x < 64; x += 8) {
            if (Math.random() > 0.42) {
              ctx.globalAlpha = 0.3 + Math.random() * 0.7;
              ctx.fillRect(x, y, 4, 5);
            }
          }
        }
        winTexture = new THREE.CanvasTexture(canvas);
        winTexture.wrapS = THREE.RepeatWrapping;
        winTexture.wrapT = THREE.RepeatWrapping;
        winTexture.repeat.set(2, 6);
      }
    }

    this.roadMaterial = new THREE.MeshStandardMaterial({
      color: 0x070b14,
      roughness: 0.24,
      metalness: 0.88,
      emissiveMap: roadTex,
      emissive: new THREE.Color(this.currentPalette.trackLine),
      emissiveIntensity: 0.45
    });

    /** Slab, guardrails and supports. Its colour is the circuit's neon. */
    this.structureMaterial = createStructureMaterial(this.currentPalette.trackLine);

    this.archMaterial = new THREE.MeshBasicMaterial({
      color: this.currentPalette.trackLine,
      wireframe: true
    });

    this.splitMaterial = new THREE.MeshStandardMaterial({
      color: 0x091628,
      roughness: 0.22,
      metalness: 0.9,
      emissive: new THREE.Color(0x00ff88),
      emissiveMap: createDeckTexture(),
      emissiveIntensity: 0.6
    });

    this.pitMaterial = new THREE.MeshBasicMaterial({
      color: 0x00ff88,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide
    });

    this.rampMaterial = new THREE.MeshBasicMaterial({
      color: 0xff9900
    });

    this.windowMaterial = new THREE.MeshStandardMaterial({
      color: 0x0c1428,
      roughness: 0.35,
      metalness: 0.75,
      emissiveMap: winTexture,
      emissive: new THREE.Color(this.currentPalette.trackLine),
      emissiveIntensity: 0.65
    });
  }

  _buildContinuousChunks() {
    const mats = {
      roadMat: this.roadMaterial,
      structureMat: this.structureMaterial,
      splitMat: this.splitMaterial,
      pitMat: this.pitMaterial
    };
    this.props = new TrackProps(this.totalSegments, {
      archMat: this.archMaterial,
      rampMat: this.rampMaterial,
      signMat: new THREE.MeshBasicMaterial({ map: createGapSignTexture() }),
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

  _buildStarfield() {
    const starCount = 650;
    const starGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(starCount * 3);

    for (let i = 0; i < starCount * 3; i += 3) {
      positions[i] = (Math.random() - 0.5) * 380;
      positions[i + 1] = 18 + Math.random() * 170;
      positions[i + 2] = -Math.random() * 820;
    }

    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const starMat = new THREE.PointsMaterial({
      color: 0x00ffff,
      size: 1.8,
      transparent: true,
      opacity: 0.75
    });

    this.starfield = new THREE.Points(starGeo, starMat);
    this.root.add(this.starfield);

    this.sunMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(SynthSunShader.uniforms),
      vertexShader: SynthSunShader.vertexShader,
      fragmentShader: SynthSunShader.fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false
    });
    const sunGeo = new THREE.PlaneGeometry(185, 185);
    this.horizonSun = new THREE.Mesh(sunGeo, this.sunMat);
    this.horizonSun.position.set(0, 52, -520);
    this.root.add(this.horizonSun);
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
    _colorTargetHazard.setHex(this.targetPalette.hazard);

    const circuitDef = getCircuitByIndex(safeIdx);
    this.spline.clearCustomTrack();
    this.spline.configureCircuit(safeIdx, this.targetPalette, circuitDef.featureZones);
    weatherSystem.setWeather(this.targetPalette.weather);

    // Adjust road roughness dynamically based on circuit wetness
    if (this.roadMaterial) {
      const wetness = this.targetPalette.wetness ?? 0.5;
      this.roadMaterial.roughness = Math.max(0.10, 0.36 - wetness * 0.22);
    }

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
    _colorTargetHazard.setHex(this.targetPalette.hazard);

    this.spline.applyCustomTrack(splineTrack);
    weatherSystem.setWeather(def.weather || this.targetPalette.weather);
    if (this.roadMaterial) {
      const wetness = this.targetPalette.wetness ?? 0.5;
      this.roadMaterial.roughness = Math.max(0.10, 0.36 - wetness * 0.22);
    }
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
    const alignedStart = Math.max(0, Math.floor(playerS / this.segmentLength) * this.segmentLength);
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
    this.megacity.update(playerS, this.spline, _colorTargetLine);

    // 3. Update Biome Weather Particles
    weatherSystem.update(dt, playerX, playerY, playerZ);

    // 4. Parallax Starfield & Synthwave Horizon Sun
    if (this.starfield) {
      this.starfield.position.z = playerZ * 0.85;
    }
    if (this.horizonSun) {
      const horizonTrack = this.getTrackTransform(playerZ - 260, _segTrackTransform);
      this.horizonSun.position.x = horizonTrack.x * 0.7;
      this.horizonSun.position.y = horizonTrack.y + 48;
      this.horizonSun.position.z = playerZ - 520;
      this.sunMat.uniforms.uTime.value += dt;
    }

    // 5. Smooth Biome Palette & Atmosphere Transition over ~2.5s (§3.1) - Zero Allocation
    const lerpFactor = 1 - Math.exp(-0.9 * dt);
    if (this.structureMaterial) {
      this.structureMaterial.color.lerp(_colorTargetLine, lerpFactor);
      this.archMaterial.color.lerp(_colorTargetLine, lerpFactor);
    }
    if (this.roadMaterial) {
      this.roadMaterial.emissive.lerp(_colorTargetLine, lerpFactor);
    }
    if (this.windowMaterial) {
      this.windowMaterial.emissive.lerp(_colorTargetLine, lerpFactor);
    }
    if (this.sunMat) {
      this.sunMat.uniforms.uColorTop.value.lerp(_colorTargetSun, lerpFactor);
      this.sunMat.uniforms.uColorBottom.value.lerp(_colorTargetHazard, lerpFactor);
    }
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
