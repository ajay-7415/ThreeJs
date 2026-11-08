/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Procedural 3D Interior Cockpit & Animated Steering Yoke
 * GEMINI.md §1.2 & §3.2 Standard:
 * - Activated automatically when CameraSystem enters `COCKPIT_3D` mode
 * - Zero hot-path allocations during per-frame dashboard telemetry updates
 * - Features:
 *   1. Carbon-fiber wrap-around cockpit binnacle, side A-pillars, and overhead Halo arch
 *   2. Articulated F1/Cyber-Hypercar Steering Yoke with paddle shifters & 10-LED shift strip
 *   3. Translucent Holographic HUD Display with 12-segment RPM arc, Shield bar & Boost bar
 *   4. Illuminated EMP Nova & DRS status beacons
 */

import * as THREE from 'three';

const _cCyan = new THREE.Color(0x00ffff);
const _cGreen = new THREE.Color(0x00ff88);
const _cAmber = new THREE.Color(0xffaa00);
const _cRed = new THREE.Color(0xff0044);
const _cDim = new THREE.Color(0x0a192f);

export class CockpitInterior {
  constructor() {
    this.root = new THREE.Group();
    this.root.visible = false;
    // Positioned around the COCKPIT_3D camera seat (0, 0.88, -0.15)
    this.root.position.set(0, 0.56, -0.45);

    this.yokeGroup = new THREE.Group();
    this.shiftLedMaterials = [];
    this.rpmBarMaterials = [];
    this.shieldBarMesh = null;
    this.boostBarMesh = null;
    this.empBeaconMat = null;
    this.drsBeaconMat = null;
    this.holoFrameMat = null;

    this._buildCockpitGeometry();
  }

  _buildCockpitGeometry() {
    const dashCarbonMat = new THREE.MeshStandardMaterial({
      color: 0x070b14,
      metalness: 0.78,
      roughness: 0.36
    });

    const brushedAlloyMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.92,
      roughness: 0.22
    });

    this.holoFrameMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    // 1. Main Dashboard Cowl & Instrument Hood
    const cowlGeo = new THREE.BoxGeometry(1.42, 0.18, 0.52);
    const cowl = new THREE.Mesh(cowlGeo, dashCarbonMat);
    cowl.position.set(0, -0.08, -0.24);
    this.root.add(cowl);

    const hoodVisorGeo = new THREE.BoxGeometry(0.68, 0.03, 0.32);
    const hoodVisor = new THREE.Mesh(hoodVisorGeo, dashCarbonMat);
    hoodVisor.position.set(0, 0.14, -0.16);
    hoodVisor.rotation.x = 0.12;
    this.root.add(hoodVisor);

    // 2. Left & Right Canopy A-Pillars + Overhead Halo Arch
    const pillarGeo = new THREE.BoxGeometry(0.055, 0.68, 0.08);
    const leftPillar = new THREE.Mesh(pillarGeo, dashCarbonMat);
    leftPillar.position.set(-0.62, 0.24, -0.28);
    leftPillar.rotation.z = -0.26;
    leftPillar.rotation.x = 0.42;

    const rightPillar = new THREE.Mesh(pillarGeo, dashCarbonMat);
    rightPillar.position.set(0.62, 0.24, -0.28);
    rightPillar.rotation.z = 0.26;
    rightPillar.rotation.x = 0.42;

    const topHeader = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.045, 0.12), dashCarbonMat);
    topHeader.position.set(0, 0.54, -0.12);
    this.root.add(leftPillar, rightPillar, topHeader);

    // Ambient Neon Accent Strips along Dashboard Sill
    const sillStripGeo = new THREE.BoxGeometry(1.36, 0.012, 0.018);
    const sillStrip = new THREE.Mesh(sillStripGeo, this.holoFrameMat);
    sillStrip.position.set(0, 0.02, -0.02);
    this.root.add(sillStrip);

    // 3. Center Holographic Telemetry Glass Projector
    const holoScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.22), this.holoFrameMat);
    holoScreen.position.set(0, 0.08, -0.18);
    holoScreen.rotation.x = -0.18;
    this.root.add(holoScreen);

    // 12-Segment Digital Tachometer Arc on Holographic Screen
    const segGeo = new THREE.PlaneGeometry(0.028, 0.052);
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: _cDim.clone(),
        side: THREE.DoubleSide
      });
      this.rpmBarMaterials.push(mat);
      const seg = new THREE.Mesh(segGeo, mat);
      const t = i / 11;
      seg.position.set(-0.22 + t * 0.44, 0.11 + Math.sin(t * Math.PI) * 0.025, -0.172);
      seg.rotation.x = -0.18;
      this.root.add(seg);
    }

    // Shield Integrity Bar (Left) & Nitrous Boost Bar (Right) on Dash
    const barGeo = new THREE.PlaneGeometry(0.20, 0.018);
    barGeo.translate(0.10, 0, 0); // Left-aligned scale pivot
    const shieldMat = new THREE.MeshBasicMaterial({ color: 0x00ff88, side: THREE.DoubleSide });
    this.shieldBarMesh = new THREE.Mesh(barGeo, shieldMat);
    this.shieldBarMesh.position.set(-0.23, 0.025, -0.17);
    this.shieldBarMesh.rotation.x = -0.18;
    this.root.add(this.shieldBarMesh);

    const boostMat = new THREE.MeshBasicMaterial({ color: 0x00ffff, side: THREE.DoubleSide });
    this.boostBarMesh = new THREE.Mesh(barGeo, boostMat);
    this.boostBarMesh.position.set(0.03, 0.025, -0.17);
    this.boostBarMesh.rotation.x = -0.18;
    this.root.add(this.boostBarMesh);

    // EMP & DRS Status Beacons
    this.empBeaconMat = new THREE.MeshBasicMaterial({ color: 0x00ffff });
    const empBeacon = new THREE.Mesh(new THREE.CircleGeometry(0.022, 12), this.empBeaconMat);
    empBeacon.position.set(-0.34, 0.08, -0.16);
    this.root.add(empBeacon);

    this.drsBeaconMat = new THREE.MeshBasicMaterial({ color: 0xff007f });
    const drsBeacon = new THREE.Mesh(new THREE.CircleGeometry(0.022, 12), this.drsBeaconMat);
    drsBeacon.position.set(0.34, 0.08, -0.16);
    this.root.add(drsBeacon);

    // 4. Articulated F1 / Hypercar Steering Yoke & Steering Column
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.28, 12), brushedAlloyMat);
    column.rotation.x = Math.PI / 2 - 0.22;
    column.position.set(0, -0.02, -0.04);
    this.root.add(column);

    this.yokeGroup.position.set(0, 0.01, 0.08);
    this.yokeGroup.rotation.x = -0.22;
    this.root.add(this.yokeGroup);

    // Yoke Center Hub & Left/Right Sculpted Grips
    const hub = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.035), dashCarbonMat);
    this.yokeGroup.add(hub);

    const gripGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.19, 10);
    const leftGrip = new THREE.Mesh(gripGeo, brushedAlloyMat);
    leftGrip.position.set(-0.145, 0, 0);
    leftGrip.rotation.z = 0.14;
    const rightGrip = new THREE.Mesh(gripGeo, brushedAlloyMat);
    rightGrip.position.set(0.145, 0, 0);
    rightGrip.rotation.z = -0.14;
    this.yokeGroup.add(leftGrip, rightGrip);

    // Top Bridge with 10 Shift-Light LEDs
    const topBridge = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.028, 0.03), dashCarbonMat);
    topBridge.position.set(0, 0.068, 0);
    this.yokeGroup.add(topBridge);

    const ledGeo = new THREE.BoxGeometry(0.018, 0.012, 0.01);
    for (let i = 0; i < 10; i++) {
      const lMat = new THREE.MeshBasicMaterial({ color: _cDim.clone() });
      this.shiftLedMaterials.push(lMat);
      const led = new THREE.Mesh(ledGeo, lMat);
      led.position.set(-0.105 + i * 0.0233, 0.068, 0.016);
      this.yokeGroup.add(led);
    }

    // Shift Paddles behind Yoke
    const paddleGeo = new THREE.BoxGeometry(0.035, 0.09, 0.008);
    const leftPaddle = new THREE.Mesh(paddleGeo, this.holoFrameMat);
    leftPaddle.position.set(-0.11, 0.01, -0.025);
    const rightPaddle = new THREE.Mesh(paddleGeo, this.holoFrameMat);
    rightPaddle.position.set(0.11, 0.01, -0.025);
    this.yokeGroup.add(leftPaddle, rightPaddle);
  }

  setVisible(visible) {
    this.root.visible = !!visible;
  }

  /**
   * Update steering yoke angle, shift LEDs, RPM tachometer, and shield/boost bars in-place.
   * Zero heap allocations.
   */
  update(dt, steerAngle, speedRatio, shieldPct, boostPct, empPct, isBoosting) {
    if (!this.root.visible) return;

    // 1. Rotate steering yoke proportional to wheel steer angle
    this.yokeGroup.rotation.z = steerAngle * 2.35;

    // 2. Update 10-LED Shift Strip on Yoke
    const activeLeds = Math.min(10, Math.floor(speedRatio * 11));
    for (let i = 0; i < 10; i++) {
      const mat = this.shiftLedMaterials[i];
      if (i < activeLeds) {
        if (i < 4) mat.color.copy(_cCyan);
        else if (i < 7) mat.color.copy(_cGreen);
        else if (i < 9) mat.color.copy(_cAmber);
        else mat.color.copy(_cRed);
      } else {
        mat.color.copy(_cDim);
      }
    }

    // 3. Update 12-Segment Holographic RPM Arc
    const activeRpm = Math.min(12, Math.floor(speedRatio * 13));
    for (let i = 0; i < 12; i++) {
      const mat = this.rpmBarMaterials[i];
      if (i < activeRpm) {
        if (isBoosting) mat.color.copy(_cRed);
        else if (i < 8) mat.color.copy(_cCyan);
        else mat.color.copy(_cAmber);
      } else {
        mat.color.copy(_cDim);
      }
    }

    // 4. Scale Shield & Boost Bars cleanly
    if (this.shieldBarMesh) {
      const sNorm = Math.max(0.02, Math.min(1.0, shieldPct / 100));
      this.shieldBarMesh.scale.x = sNorm;
      this.shieldBarMesh.material.color.copy(sNorm < 0.3 ? _cRed : _cGreen);
    }

    if (this.boostBarMesh) {
      const bNorm = Math.max(0.02, Math.min(1.0, boostPct / 100));
      this.boostBarMesh.scale.x = bNorm;
      this.boostBarMesh.material.color.copy(isBoosting ? _cAmber : _cCyan);
    }

    if (this.empBeaconMat) {
      this.empBeaconMat.color.copy(empPct >= 100 ? _cCyan : _cDim);
    }

    if (this.drsBeaconMat) {
      this.drsBeaconMat.color.copy(isBoosting ? _cRed : _cDim);
    }
  }
}

