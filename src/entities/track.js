/**
 * CYBERDRIVE 2099 - Infinite Procedural Neon Track & Cyberpunk Skyline
 * GEMINI.md §1.1, §1.2 & §3.1 Standard
 * - Procedural streaming road chunks recycled ahead of player
 * - Glowing neon highway rails and digital grid lines
 * - Dynamic procedural 3D skyscraper skyline with illuminated windows
 * - Smooth sector biome color lerping
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { renderEngine } from '../graphics/renderer.js';

// Pre-allocated module scratch objects (§1.2 Zero Hot-Path Allocation)
const _defaultTrackTransform = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0 };
const _segTrackTransform = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0 };
const _colorTargetLine = new THREE.Color();
const _colorTargetFog = new THREE.Color();
const _colorTargetSky = new THREE.Color();
const _colorTargetAmbient = new THREE.Color();
const _colorTargetSun = new THREE.Color();
const _colorTargetHazard = new THREE.Color();
const _dummyMatrix = new THREE.Matrix4();
const _dummyPos = new THREE.Vector3();
const _dummyQuat = new THREE.Quaternion();
const _dummyScale = new THREE.Vector3();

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

      // Vertical gradient from bottom magenta/hazard to top cyan/sun
      vec3 col = mix(uColorBottom, uColorTop, vUv.y);

      // Synthwave horizontal scanline cutouts in lower half of the sun
      float scanRegion = smoothstep(0.58, 0.05, vUv.y);
      float stripePhase = fract(vUv.y * 16.0 - uTime * 0.35);
      float threshold = mix(0.0, 0.55, scanRegion);
      float stripeMask = step(threshold, stripePhase);

      float edgeSoft = smoothstep(1.0, 0.92, dist);
      gl_FragColor = vec4(col, stripeMask * edgeSoft * 0.9);
    }
  `
};

class TrackManager {
  constructor() {
    this.root = new THREE.Group();
    this.segments = [];
    this.skyscrapers = [];
    this.starfield = null;

    this.segmentLength = CONFIG.PHYSICS.TRACK_SEGMENT_LENGTH;
    this.totalSegments = CONFIG.PHYSICS.VISIBLE_SEGMENTS;
    this.trackWidth = CONFIG.PHYSICS.MAX_LANE_X * 2 + 4; // 32 units wide

    this.currentSectorIndex = 0;
    this.targetPalette = CONFIG.PROGRESSION.SECTOR_PALETTES[0];
    this.currentPalette = { ...this.targetPalette };
    _colorTargetLine.setHex(this.targetPalette.trackLine);
    _colorTargetFog.setHex(this.targetPalette.fog);
    _colorTargetSky.setHex(this.targetPalette.skyTop);
    _colorTargetAmbient.setHex(this.targetPalette.ambient);
    _colorTargetSun.setHex(this.targetPalette.sun);
    _colorTargetHazard.setHex(this.targetPalette.hazard);

    // Shared Materials
    this.roadMaterial = null;
    this.railMaterial = null;
    this.archMaterial = null;
    this.buildingMaterial = null;
    this.windowMaterial = null;

    this._initMaterials();
    this._buildSegments();
    this._buildCitySkyline();
    this._buildStarfield();
  }

  getTrackTransform(z, out = _defaultTrackTransform) {
    if (z > -60) {
      out.x = 0;
      out.y = 0;
      out.pitch = 0;
      out.yaw = 0;
      out.roll = 0;
      return out;
    }
    const blend = Math.min(1.0, (-60 - z) / 80);
    const curveX = Math.sin(z * 0.005) * 15.0 * blend;
    const elevY = (Math.sin(z * 0.007) * 3.8 + Math.cos(z * 0.015) * 2.0) * blend;

    const deltaZ = 2.0;
    const nextZ = z - deltaZ;
    const nextBlend = Math.min(1.0, (-60 - nextZ) / 80);
    const nextX = Math.sin(nextZ * 0.005) * 15.0 * nextBlend;
    const nextY = (Math.sin(nextZ * 0.007) * 3.8 + Math.cos(nextZ * 0.015) * 2.0) * nextBlend;

    const dX = nextX - curveX;
    const dY = nextY - elevY;

    const yaw = Math.atan2(dX, deltaZ);
    const pitch = -Math.atan2(dY, deltaZ);
    const roll = -yaw * 0.65;

    out.x = curveX;
    out.y = elevY;
    out.pitch = pitch;
    out.yaw = yaw;
    out.roll = roll;
    return out;
  }

  _applySegmentTransform(segment, z) {
    const t = this.getTrackTransform(z, _segTrackTransform);
    segment.position.set(t.x, t.y, z);
    segment.rotation.set(t.pitch, t.yaw, t.roll);
  }

  _initMaterials() {
    // Procedural Neon Highway Cyber-Grid & Lane Divider Texture (§1.1 & §3.1)
    const roadCanvas = document.createElement('canvas');
    roadCanvas.width = 256;
    roadCanvas.height = 256;
    const rCtx = roadCanvas.getContext('2d');
    rCtx.fillStyle = '#000000';
    rCtx.fillRect(0, 0, 256, 256);

    // Subtle transverse digital grid lines
    rCtx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    rCtx.lineWidth = 2;
    for (let y = 0; y < 256; y += 32) {
      rCtx.beginPath();
      rCtx.moveTo(0, y);
      rCtx.lineTo(256, y);
      rCtx.stroke();
    }

    // Glowing Outer Track Edge Strips
    rCtx.fillStyle = '#ffffff';
    rCtx.fillRect(6, 0, 4, 256);
    rCtx.fillRect(246, 0, 4, 256);

    // Dashed Lane Dividers (separating Left, Center, Right lanes)
    rCtx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    for (let y = 12; y < 256; y += 64) {
      rCtx.fillRect(84, y, 3, 36);
      rCtx.fillRect(169, y, 3, 36);
    }

    // Center Lane Speed Chevrons
    rCtx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    rCtx.lineWidth = 3;
    for (let y = 32; y < 256; y += 128) {
      rCtx.beginPath();
      rCtx.moveTo(114, y + 18);
      rCtx.lineTo(128, y);
      rCtx.lineTo(142, y + 18);
      rCtx.stroke();
    }

    const roadTex = new THREE.CanvasTexture(roadCanvas);
    roadTex.wrapS = THREE.RepeatWrapping;
    roadTex.wrapT = THREE.RepeatWrapping;
    roadTex.repeat.set(1, 2);

    this.roadMaterial = new THREE.MeshStandardMaterial({
      color: 0x070b14,
      roughness: 0.28,
      metalness: 0.85,
      emissiveMap: roadTex,
      emissive: new THREE.Color(this.currentPalette.trackLine),
      emissiveIntensity: 0.42,
    });

    this.railMaterial = new THREE.MeshBasicMaterial({
      color: this.currentPalette.trackLine,
    });

    this.archMaterial = new THREE.MeshBasicMaterial({
      color: this.currentPalette.trackLine,
      wireframe: true,
    });

    this.buildingMaterial = new THREE.MeshStandardMaterial({
      color: 0x060810,
      roughness: 0.8,
      metalness: 0.2,
    });

    // Procedural illuminated window canvas texture
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#060810';
    ctx.fillRect(0, 0, 64, 128);
    ctx.fillStyle = '#ffffff';
    for (let y = 4; y < 128; y += 8) {
      for (let x = 4; x < 64; x += 8) {
        if (Math.random() > 0.45) {
          ctx.globalAlpha = 0.3 + Math.random() * 0.7;
          ctx.fillRect(x, y, 4, 5);
        }
      }
    }
    const winTexture = new THREE.CanvasTexture(canvas);
    winTexture.wrapS = THREE.RepeatWrapping;
    winTexture.wrapT = THREE.RepeatWrapping;
    winTexture.repeat.set(2, 6);

    this.windowMaterial = new THREE.MeshStandardMaterial({
      color: 0x0c1428,
      roughness: 0.35,
      metalness: 0.75,
      emissiveMap: winTexture,
      emissive: new THREE.Color(this.currentPalette.trackLine),
      emissiveIntensity: 0.65,
    });
  }

  _buildSegments() {
    const roadGeo = new THREE.PlaneGeometry(this.trackWidth, this.segmentLength);
    roadGeo.rotateX(-Math.PI / 2);

    const railGeo = new THREE.BoxGeometry(0.3, 0.45, this.segmentLength);
    const archGeo = new THREE.TorusGeometry(12, 0.25, 6, 24, Math.PI);

    for (let i = 0; i < this.totalSegments; i++) {
      const segment = new THREE.Group();

      // Road Surface
      const road = new THREE.Mesh(roadGeo, this.roadMaterial);
      road.position.y = 0;
      segment.add(road);

      // Glowing Guardrails
      const leftRail = new THREE.Mesh(railGeo, this.railMaterial);
      leftRail.position.set(-this.trackWidth / 2, 0.22, 0);
      const rightRail = new THREE.Mesh(railGeo, this.railMaterial);
      rightRail.position.set(this.trackWidth / 2, 0.22, 0);
      segment.add(leftRail, rightRail);

      // Holographic Arch Every 3 Segments
      if (i % 3 === 0) {
        const arch = new THREE.Mesh(archGeo, this.archMaterial);
        arch.position.set(0, 0, 0);
        arch.rotation.y = Math.PI / 2;
        segment.add(arch);
      }

      // Initial Z positioning: stretches ahead from z = 0 into negative Z
      const zPos = -i * this.segmentLength;
      this._applySegmentTransform(segment, zPos);
      this.root.add(segment);
      this.segments.push(segment);
    }
  }

  _buildCitySkyline() {
    // Batch all 36 towering skyscrapers into a single InstancedMesh draw call (§1.2 Draw Call Budget)
    const numBuildings = 36;
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);

    this.skyscraperInstanced = new THREE.InstancedMesh(boxGeo, this.windowMaterial, numBuildings);
    this.skyscraperInstanced.frustumCulled = false;

    for (let i = 0; i < numBuildings; i++) {
      const side = (i % 2 === 0 ? 1 : -1);
      const dist = 45 + Math.random() * 65;
      const z = -(i * 28 + Math.random() * 20);
      const width = 12 + Math.random() * 16;
      const depth = 12 + Math.random() * 16;
      const height = 45 + Math.random() * 110;

      const t = this.getTrackTransform(z, _segTrackTransform);
      const x = t.x + side * dist;
      const y = t.y + height / 2 - 10;

      _dummyPos.set(x, y, z);
      _dummyQuat.identity();
      _dummyScale.set(width, height, depth);
      _dummyMatrix.compose(_dummyPos, _dummyQuat, _dummyScale);
      this.skyscraperInstanced.setMatrixAt(i, _dummyMatrix);

      this.skyscrapers.push({ index: i, x, y, z, width, height, depth, side, dist });
    }

    this.skyscraperInstanced.instanceMatrix.needsUpdate = true;
    this.root.add(this.skyscraperInstanced);
  }

  _buildStarfield() {
    // Starfield warp particles (§3.1)
    const starCount = 600;
    const starGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(starCount * 3);

    for (let i = 0; i < starCount * 3; i += 3) {
      positions[i] = (Math.random() - 0.5) * 350;
      positions[i + 1] = 20 + Math.random() * 160;
      positions[i + 2] = -Math.random() * 800;
    }

    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const starMat = new THREE.PointsMaterial({
      color: 0x00ffff,
      size: 1.8,
      transparent: true,
      opacity: 0.75,
    });

    this.starfield = new THREE.Points(starGeo, starMat);
    this.root.add(this.starfield);

    // Synthwave Retro Horizon Sun (§3.1 Single-Draw Cheap Backdrop)
    this.sunMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(SynthSunShader.uniforms),
      vertexShader: SynthSunShader.vertexShader,
      fragmentShader: SynthSunShader.fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false
    });
    const sunGeo = new THREE.PlaneGeometry(180, 180);
    this.horizonSun = new THREE.Mesh(sunGeo, this.sunMat);
    this.horizonSun.position.set(0, 52, -520);
    this.root.add(this.horizonSun);
  }

  setSector(sectorIndex) {
    if (sectorIndex >= 0 && sectorIndex < CONFIG.PROGRESSION.SECTOR_PALETTES.length) {
      this.currentSectorIndex = sectorIndex;
      this.targetPalette = CONFIG.PROGRESSION.SECTOR_PALETTES[sectorIndex];
      _colorTargetLine.setHex(this.targetPalette.trackLine);
      _colorTargetFog.setHex(this.targetPalette.fog);
      _colorTargetSky.setHex(this.targetPalette.skyTop);
      _colorTargetAmbient.setHex(this.targetPalette.ambient);
      _colorTargetSun.setHex(this.targetPalette.sun);
      _colorTargetHazard.setHex(this.targetPalette.hazard);
    }
  }

  update(playerZ, dt) {
    // 1. Recycle road segments ahead of player (§1.2)
    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i];
      if (seg.position.z > playerZ + this.segmentLength) {
        let minZ = 0;
        for (let j = 0; j < this.segments.length; j++) {
          if (this.segments[j].position.z < minZ) minZ = this.segments[j].position.z;
        }
        const newZ = minZ - this.segmentLength;
        this._applySegmentTransform(seg, newZ);
      }
    }

    // 2. Recycle instanced background skyscrapers along 3D track curve
    let instanceDirty = false;
    for (let i = 0; i < this.skyscrapers.length; i++) {
      const b = this.skyscrapers[i];
      if (b.z > playerZ + 40) {
        let minZ = playerZ;
        for (let j = 0; j < this.skyscrapers.length; j++) {
          if (this.skyscrapers[j].z < minZ) minZ = this.skyscrapers[j].z;
        }
        b.z = minZ - (25 + Math.random() * 20);
        const t = this.getTrackTransform(b.z, _segTrackTransform);
        b.x = t.x + b.side * b.dist;
        b.y = t.y + b.height / 2 - 10;

        _dummyPos.set(b.x, b.y, b.z);
        _dummyScale.set(b.width, b.height, b.depth);
        _dummyMatrix.compose(_dummyPos, _dummyQuat, _dummyScale);
        this.skyscraperInstanced.setMatrixAt(b.index, _dummyMatrix);
        instanceDirty = true;
      }
    }
    if (instanceDirty && this.skyscraperInstanced) {
      this.skyscraperInstanced.instanceMatrix.needsUpdate = true;
    }

    // 3. Move starfield & synthwave horizon sun relative to player for parallax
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

    // 4. Smooth Biome Palette & Atmosphere Transition over ~2.5s (§3.1) - Zero Allocation
    const lerpFactor = 1 - Math.exp(-0.9 * dt);
    if (this.railMaterial) {
      this.railMaterial.color.lerp(_colorTargetLine, lerpFactor);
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
