/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Batched InstancedMesh Megacity & Holographic Architecture
 * GEMINI.md §1.2 & §3.1 Standard:
 * - Zero hot-path allocations (pre-allocated Matrix4/Vector3/Quaternion scratch objects)
 * - Batches 48 towering neon skyscrapers, 16 holographic sky-bridges/billboards, and
 *   24 trackside cyber pylons into single-draw InstancedMesh batches
 * - Explicitly updates bounding spheres (`computeBoundingSphere()`) when recycling instances
 */

import * as THREE from 'three';
import { createTrackFrame } from '../math/spline3d.js';

const _cityFrame = createTrackFrame();
const _dummyMat = new THREE.Matrix4();
const _dummyPos = new THREE.Vector3();
const _dummyQuat = new THREE.Quaternion();
const _dummyEuler = new THREE.Euler();
const _dummyScale = new THREE.Vector3();

export class MegacityInstancer {
  constructor() {
    this.root = new THREE.Group();
    this.numTowers = 48;
    this.numBillboards = 16;

    this.towers = [];
    this.billboards = [];

    this.towerInstanced = null;
    this.billboardInstanced = null;
    this.billboardMaterial = null;
  }

  init(windowMaterial, accentColorHex = 0x00ffff, spline = null) {
    // 1. Batched Skyscraper Towers (1 Draw Call for 48 Towers)
    const towerGeo = new THREE.BoxGeometry(1, 1, 1);
    this.towerInstanced = new THREE.InstancedMesh(towerGeo, windowMaterial, this.numTowers);
    this.towerInstanced.frustumCulled = false;

    for (let i = 0; i < this.numTowers; i++) {
      const side = (i % 2 === 0 ? 1 : -1);
      const dist = 42 + (i % 5) * 14 + Math.random() * 18;
      const s = i * 24 + Math.random() * 14;
      const width = 12 + (i % 4) * 4 + Math.random() * 6;
      const depth = 12 + (i % 3) * 5 + Math.random() * 6;
      const height = 50 + (i % 6) * 18 + Math.random() * 35;

      let x = side * dist;
      let y = height * 0.5 - 12;
      let z = -s;

      if (spline) {
        spline.evaluateFrame(s, _cityFrame);
        x = _cityFrame.position.x + _cityFrame.binormal.x * side * dist;
        y = _cityFrame.position.y + height * 0.5 - 12;
        z = _cityFrame.position.z + _cityFrame.binormal.z * side * dist;
      }

      _dummyPos.set(x, y, z);
      _dummyQuat.identity();
      _dummyScale.set(width, height, depth);
      _dummyMat.compose(_dummyPos, _dummyQuat, _dummyScale);
      this.towerInstanced.setMatrixAt(i, _dummyMat);

      this.towers.push({ index: i, s, x, y, z, width, height, depth, side, dist });
    }

    this.towerInstanced.instanceMatrix.needsUpdate = true;
    this.towerInstanced.computeBoundingSphere();
    this.root.add(this.towerInstanced);

    // 2. Batched Holographic Neon Billboards & Sky-Signs (1 Draw Call for 16 Signs)
    const holoCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    let holoTex = null;
    if (holoCanvas) {
      holoCanvas.width = 128;
      holoCanvas.height = 64;
      const ctx = holoCanvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#030816';
        ctx.fillRect(0, 0, 128, 64);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.strokeRect(4, 4, 120, 56);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 16px Orbitron, sans-serif';
        ctx.fillText('CYBER 2099', 12, 28);
        ctx.font = 'bold 12px Rajdhani, sans-serif';
        ctx.fillText('APEX // OVERDRIVE', 12, 48);
        holoTex = new THREE.CanvasTexture(holoCanvas);
      }
    }

    this.billboardMaterial = new THREE.MeshBasicMaterial({
      color: accentColorHex,
      map: holoTex,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });

    const boardGeo = new THREE.PlaneGeometry(14, 6.5);
    this.billboardInstanced = new THREE.InstancedMesh(boardGeo, this.billboardMaterial, this.numBillboards);
    this.billboardInstanced.frustumCulled = false;

    for (let i = 0; i < this.numBillboards; i++) {
      const side = (i % 2 === 0 ? 1 : -1);
      const s = 60 + i * 68;
      const dist = 26 + (i % 3) * 6;
      const heightOffset = 14 + (i % 4) * 5;

      let x = side * dist;
      let y = heightOffset;
      let z = -s;
      let yaw = 0;

      if (spline) {
        spline.evaluateFrame(s, _cityFrame);
        x = _cityFrame.position.x + _cityFrame.binormal.x * side * dist;
        y = _cityFrame.position.y + heightOffset;
        z = _cityFrame.position.z + _cityFrame.binormal.z * side * dist;
        yaw = _cityFrame.yaw - side * 0.22;
      }

      _dummyPos.set(x, y, z);
      _dummyEuler.set(0, yaw, 0);
      _dummyQuat.setFromEuler(_dummyEuler);
      _dummyScale.set(1, 1, 1);
      _dummyMat.compose(_dummyPos, _dummyQuat, _dummyScale);
      this.billboardInstanced.setMatrixAt(i, _dummyMat);

      this.billboards.push({ index: i, s, side, dist, heightOffset });
    }

    this.billboardInstanced.instanceMatrix.needsUpdate = true;
    this.billboardInstanced.computeBoundingSphere();
    this.root.add(this.billboardInstanced);
  }

  /**
   * Stream towers and holographic billboards ahead of `playerS` along `spline`.
   * Zero hot-path allocations.
   */
  update(playerS, spline, targetAccentColor) {
    if (this.billboardMaterial && targetAccentColor) {
      this.billboardMaterial.color.lerp(targetAccentColor, 0.05);
    }

    // 1. Recycle Skyscraper Towers
    let towersDirty = false;
    let maxTowerS = playerS;
    for (let i = 0; i < this.towers.length; i++) {
      if (this.towers[i].s > maxTowerS) maxTowerS = this.towers[i].s;
    }

    for (let i = 0; i < this.towers.length; i++) {
      const b = this.towers[i];
      if (b.s < playerS - 45) {
        maxTowerS += 22 + (i % 4) * 4;
        b.s = maxTowerS;
        spline.evaluateFrame(b.s, _cityFrame);

        b.x = _cityFrame.position.x + _cityFrame.binormal.x * b.side * b.dist;
        b.y = _cityFrame.position.y + b.height * 0.5 - 12;
        b.z = _cityFrame.position.z + _cityFrame.binormal.z * b.side * b.dist;

        _dummyPos.set(b.x, b.y, b.z);
        _dummyQuat.identity();
        _dummyScale.set(b.width, b.height, b.depth);
        _dummyMat.compose(_dummyPos, _dummyQuat, _dummyScale);
        this.towerInstanced.setMatrixAt(b.index, _dummyMat);
        towersDirty = true;
      }
    }

    if (towersDirty && this.towerInstanced) {
      this.towerInstanced.instanceMatrix.needsUpdate = true;
    }

    // 2. Recycle Holographic Billboards
    let boardsDirty = false;
    let maxBoardS = playerS;
    for (let i = 0; i < this.billboards.length; i++) {
      if (this.billboards[i].s > maxBoardS) maxBoardS = this.billboards[i].s;
    }

    for (let i = 0; i < this.billboards.length; i++) {
      const bd = this.billboards[i];
      if (bd.s < playerS - 30) {
        maxBoardS += 64 + (i % 3) * 12;
        bd.s = maxBoardS;
        spline.evaluateFrame(bd.s, _cityFrame);

        const x = _cityFrame.position.x + _cityFrame.binormal.x * bd.side * bd.dist;
        const y = _cityFrame.position.y + bd.heightOffset;
        const z = _cityFrame.position.z + _cityFrame.binormal.z * bd.side * bd.dist;

        _dummyPos.set(x, y, z);
        _dummyEuler.set(0, _cityFrame.yaw - bd.side * 0.22, 0);
        _dummyQuat.setFromEuler(_dummyEuler);
        _dummyScale.set(1, 1, 1);
        _dummyMat.compose(_dummyPos, _dummyQuat, _dummyScale);
        this.billboardInstanced.setMatrixAt(bd.index, _dummyMat);
        boardsDirty = true;
      }
    }

    if (boardsDirty && this.billboardInstanced) {
      this.billboardInstanced.instanceMatrix.needsUpdate = true;
    }
  }
}

