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

// Pre-allocated module scratch objects (§1.2 Zero Hot-Path Allocation)
const _defaultTrackTransform = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0 };
const _segTrackTransform = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0 };
const _colorTargetLine = new THREE.Color();
const _colorTargetFog = new THREE.Color();
const _colorTargetSky = new THREE.Color();
const _colorTargetAmbient = new THREE.Color();
const _colorTargetSun = new THREE.Color();
const _colorTargetHazard = new THREE.Color();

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
    this.roadMaterial = new THREE.MeshStandardMaterial({
      color: 0x070b14,
      roughness: 0.35,
      metalness: 0.8,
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
    ctx.fillStyle = '#00ffff';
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
      color: 0x111c38,
      roughness: 0.4,
      metalness: 0.7,
      emissiveMap: winTexture,
      emissive: 0x00ffff,
      emissiveIntensity: 0.5,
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
    // Generate towering background skyscrapers on both sides of the curved highway
    const numBuildings = 36;
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);

    for (let i = 0; i < numBuildings; i++) {
      const side = (i % 2 === 0 ? 1 : -1);
      const dist = 45 + Math.random() * 65;
      const z = -(i * 28 + Math.random() * 20);
      const width = 12 + Math.random() * 16;
      const depth = 12 + Math.random() * 16;
      const height = 45 + Math.random() * 110;

      const building = new THREE.Mesh(boxGeo, this.windowMaterial);
      building.scale.set(width, height, depth);

      const t = this.getTrackTransform(z);
      building.position.set(t.x + side * dist, t.y + height / 2 - 10, z);

      this.root.add(building);
      this.skyscrapers.push({ mesh: building, side, dist, height });
    }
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
    // The closest segment behind the player gets moved to the far front
    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i];
      if (seg.position.z > playerZ + this.segmentLength) {
        // Find the farthest segment
        let minZ = 0;
        for (let j = 0; j < this.segments.length; j++) {
          if (this.segments[j].position.z < minZ) minZ = this.segments[j].position.z;
        }
        const newZ = minZ - this.segmentLength;
        this._applySegmentTransform(seg, newZ);
      }
    }

    // 2. Recycle background skyscrapers along 3D track curve
    for (let i = 0; i < this.skyscrapers.length; i++) {
      const b = this.skyscrapers[i];
      if (b.mesh.position.z > playerZ + 40) {
        let minZ = playerZ;
        for (let j = 0; j < this.skyscrapers.length; j++) {
          if (this.skyscrapers[j].mesh.position.z < minZ) minZ = this.skyscrapers[j].mesh.position.z;
        }
        const newZ = minZ - (25 + Math.random() * 20);
        const t = this.getTrackTransform(newZ, _segTrackTransform);
        b.mesh.position.set(t.x + b.side * b.dist, t.y + b.height / 2 - 10, newZ);
      }
    }

    // 3. Move starfield relative to player for parallax
    if (this.starfield) {
      this.starfield.position.z = playerZ * 0.85;
    }

    // 4. Smooth Biome Palette Transition (§3.1) - Zero Allocation
    const lerpFactor = 1 - Math.exp(-1.5 * dt);
    if (this.railMaterial) {
      this.railMaterial.color.lerp(_colorTargetLine, lerpFactor);
      this.archMaterial.color.lerp(_colorTargetLine, lerpFactor);
    }
    if (this.windowMaterial) {
      this.windowMaterial.emissive.lerp(_colorTargetLine, lerpFactor);
    }
  }
}

export const trackManager = new TrackManager();
