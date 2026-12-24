/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — 4 Sector Mega-Boss Fleet
 * GEMINI.md §1.2, §3.1 & §3.2 Standard:
 * - 100% Procedural 3D Model Construction for 4 Sector Climax Mega-Bosses:
 *   1. OMEGA_DREADNOUGHT: Capital starship with twin shield generator pylons & central plasma reactor core
 *   2. VALKYRIE_MECH: Bipedal cyber-mech with sweeping laser blades & shoulder rocket batteries
 *   3. CERBERUS_TRAIN: High-speed armored mag-lev dread-train with heavy laser turrets & magma flame vents
 *   4. CHRONOS_CORE: Singularity hypercube with counter-rotating accretion rings & gravity distortion pulse
 * - Full Spline Track-Space Navigation (s, d, h)
 * - Multi-Phase AI Combat, Attack Telegraphs, and Swept Collider Generation
 */

import * as THREE from 'three';
import { BossId } from '../../config/constants.js';
import { createSingularityMaterial, shaderRegistry } from '../../graphics/shaders/shaderLibrary.js';
import { SURF, createCarSurfaceMaterial, finishSurfaces, surfaceLabel } from '../vehicles/carSurface.js';

/** Armour mirrors the neon city like the cars do, so the hull stands out against the night sky. */
const armour = (color) => surfaceLabel(color, SURF.armour);

/** Strips of light on the side the player sees. @param {THREE.Object3D} root @param {number} color @param {number[][]} bars  [width, height, x, y, z, roll] */
function addRunningLights(root, color, bars) {
  const label = surfaceLabel(color, SURF.lamp);
  for (const [w, h, x, y, z, roll = 0] of bars) {
    root.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.12).rotateZ(roll).translate(x, y, z), label));
  }
}

// Pre-allocated scratch matrices & vectors (§1.2)
const _vPos = new THREE.Vector3();
const _mRot = new THREE.Matrix4();

export class BossFleetFactory {
  static createBossModel(bossId) {
    const model = this._buildBossModel(bossId);
    finishSurfaces(model.root, createCarSurfaceMaterial());
    return model;
  }

  static _buildBossModel(bossId) {
    switch (bossId) {
      case BossId.VALKYRIE_MECH:
        return this._buildValkyrieMech();
      case BossId.CERBERUS_TRAIN:
        return this._buildCerberusTrain();
      case BossId.CHRONOS_CORE:
        return this._buildChronosCore();
      case BossId.OMEGA_DREADNOUGHT:
      default:
        return this._buildOmegaDreadnought();
    }
  }

  // ==========================================================================
  // 1. OMEGA-7 DREADNOUGHT (Sector 1 & 6)
  // ==========================================================================
  static _buildOmegaDreadnought() {
    const root = new THREE.Group();

    const hullMat = armour(0x09101d);
    const armorMat = armour(0x162238);
    const cyanMat = new THREE.MeshBasicMaterial({ color: 0x00ffff });
    const redMat = new THREE.MeshBasicMaterial({ color: 0xff0044 });

    // Main Superstructure
    const hull = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.4, 18.5), hullMat);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(3.6, 9.2, 4), armorMat);
    nose.rotateX(Math.PI / 2);
    nose.position.set(0, 0, -11.5);
    nose.scale.set(1.0, 0.45, 1.0);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.35, 1.2), redMat);
    visor.position.set(0, 0.9, -7.5);

    // Wings
    const wingGeo = new THREE.BoxGeometry(11, 0.8, 10);
    const leftWing = new THREE.Mesh(wingGeo, hullMat);
    leftWing.position.set(-8.5, 0.2, 1);
    leftWing.rotation.z = -0.08;
    const rightWing = new THREE.Mesh(wingGeo, hullMat);
    rightWing.position.set(8.5, 0.2, 1);
    rightWing.rotation.z = 0.08;

    root.add(hull, nose, visor, leftWing, rightWing);
    addRunningLights(root, 0xff1438, [
      [10.6, 0.12, -8.5, 0.2, 6.05, -0.08], [10.6, 0.12, 8.5, 0.2, 6.05, 0.08],
      [2.2, 0.7, -2.2, -0.4, 9.3], [2.2, 0.7, 2.2, -0.4, 9.3], [6.6, 0.1, 0, 1.0, 9.3]
    ]);

    // Shield Generators
    const leftGenGroup = new THREE.Group();
    leftGenGroup.position.set(-10.5, 1.4, 1);
    const rightGenGroup = new THREE.Group();
    rightGenGroup.position.set(10.5, 1.4, 1);

    const pylonCrystalGeo = new THREE.OctahedronGeometry(1.2, 1);
    const shieldDomeGeo = new THREE.SphereGeometry(2.2, 12, 10);
    const domeMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, wireframe: true, transparent: true, opacity: 0.65 });

    const leftCrystal = new THREE.Mesh(pylonCrystalGeo, cyanMat);
    const leftDome = new THREE.Mesh(shieldDomeGeo, domeMat);
    leftGenGroup.add(leftCrystal, leftDome);

    const rightCrystal = new THREE.Mesh(pylonCrystalGeo, cyanMat);
    const rightDome = new THREE.Mesh(shieldDomeGeo, domeMat);
    rightGenGroup.add(rightCrystal, rightDome);

    root.add(leftGenGroup, rightGenGroup);

    // Central Reactor Core
    const coreGroup = new THREE.Group();
    coreGroup.position.set(0, 1.5, 3.5);
    const coreMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1.9, 1), redMat);
    const coreBarrier = new THREE.Mesh(new THREE.SphereGeometry(2.8, 16, 12), domeMat);
    coreGroup.add(coreMesh, coreBarrier);
    root.add(coreGroup);

    return {
      root,
      bossId: BossId.OMEGA_DREADNOUGHT,
      leftGenGroup,
      rightGenGroup,
      leftCrystal,
      rightCrystal,
      leftDome,
      rightDome,
      coreMesh,
      coreBarrier,
      maxGenHealth: 15,
      maxCoreHealth: 40
    };
  }

  // ==========================================================================
  // 2. VALKYRIE MECH (Sector 3 & 5)
  // ==========================================================================
  static _buildValkyrieMech() {
    const root = new THREE.Group();

    const mechMat = armour(0x111c2e);
    const whiteArmorMat = armour(0xdde7ee);
    const bladeMat = new THREE.MeshBasicMaterial({ color: 0x00ffcc });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff0055 });

    // Torso Cockpit Pod
    const torso = new THREE.Mesh(new THREE.BoxGeometry(5.2, 4.2, 4.5), mechMat);
    const chestPlate = new THREE.Mesh(new THREE.BoxGeometry(4.4, 3.2, 1.2), whiteArmorMat);
    chestPlate.position.set(0, 0.4, 2.2);

    const eyeVisor = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.35, 0.8), eyeMat);
    eyeVisor.position.set(0, 1.2, 2.6);

    // Shoulder Micro-Missile Pods (Left & Right Weakpoints)
    const leftPodGroup = new THREE.Group();
    leftPodGroup.position.set(-4.5, 2.2, 0);
    const leftPodMesh = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.2, 3.4), whiteArmorMat);
    const leftPodDome = new THREE.Mesh(new THREE.SphereGeometry(1.9, 10, 8), new THREE.MeshBasicMaterial({ color: 0x00ff88, wireframe: true, transparent: true, opacity: 0.7 }));
    leftPodGroup.add(leftPodMesh, leftPodDome);

    const rightPodGroup = new THREE.Group();
    rightPodGroup.position.set(4.5, 2.2, 0);
    const rightPodMesh = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.2, 3.4), whiteArmorMat);
    const rightPodDome = new THREE.Mesh(new THREE.SphereGeometry(1.9, 10, 8), new THREE.MeshBasicMaterial({ color: 0x00ff88, wireframe: true, transparent: true, opacity: 0.7 }));
    rightPodGroup.add(rightPodMesh, rightPodDome);

    // Dual Particle Blades
    const leftBlade = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.45, 9.5), bladeMat);
    leftBlade.position.set(-3.2, -1.8, 4.0);
    const rightBlade = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.45, 9.5), bladeMat);
    rightBlade.position.set(3.2, -1.8, 4.0);

    // Core Spark
    const coreMesh = new THREE.Mesh(new THREE.OctahedronGeometry(1.6, 1), eyeMat);
    coreMesh.position.set(0, -0.4, 2.1);

    addRunningLights(root, 0x00ffcc, [[4.8, 0.1, 0, 2.05, 2.3], [0.12, 2.6, -2.5, 0, 2.3], [0.12, 2.6, 2.5, 0, 2.3]]);
    root.add(torso, chestPlate, eyeVisor, leftPodGroup, rightPodGroup, leftBlade, rightBlade, coreMesh);

    return {
      root,
      bossId: BossId.VALKYRIE_MECH,
      leftGenGroup: leftPodGroup,
      rightGenGroup: rightPodGroup,
      leftDome: leftPodDome,
      rightDome: rightPodDome,
      leftBlade,
      rightBlade,
      coreMesh,
      maxGenHealth: 18,
      maxCoreHealth: 48
    };
  }

  // ==========================================================================
  // 3. CERBERUS TRAIN (Sector 2 & 7)
  // ==========================================================================
  static _buildCerberusTrain() {
    const root = new THREE.Group();

    const trainMat = armour(0x240d0d);
    const magmaGlowMat = new THREE.MeshBasicMaterial({ color: 0xff3b00 });
    const plowMat = armour(0x1f1f1f);

    // Locomotive Dread-Head
    const head = new THREE.Mesh(new THREE.BoxGeometry(6.4, 3.8, 9.2), trainMat);
    head.position.set(0, 1.2, 0);

    const plow = new THREE.Mesh(new THREE.ConeGeometry(3.8, 4.2, 4), plowMat);
    plow.rotateX(Math.PI / 2);
    plow.rotateY(Math.PI / 4);
    plow.position.set(0, 0.8, -5.8);

    // Magma Cowl Louvers
    const ventL = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.8, 6.2), magmaGlowMat);
    ventL.position.set(-3.1, 2.2, 0);
    const ventR = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.8, 6.2), magmaGlowMat);
    ventR.position.set(3.1, 2.2, 0);

    // Flank Turrets (Left & Right Generators)
    const leftTurretGroup = new THREE.Group();
    leftTurretGroup.position.set(-4.2, 1.8, -1.5);
    const leftGun = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.85, 2.4, 8), trainMat);
    leftGun.rotateX(Math.PI / 2);
    const leftShield = new THREE.Mesh(new THREE.SphereGeometry(1.9, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff6600, wireframe: true, transparent: true, opacity: 0.7 }));
    leftTurretGroup.add(leftGun, leftShield);

    const rightTurretGroup = new THREE.Group();
    rightTurretGroup.position.set(4.2, 1.8, -1.5);
    const rightGun = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.85, 2.4, 8), trainMat);
    rightGun.rotateX(Math.PI / 2);
    const rightShield = new THREE.Mesh(new THREE.SphereGeometry(1.9, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff6600, wireframe: true, transparent: true, opacity: 0.7 }));
    rightTurretGroup.add(rightGun, rightShield);

    // Magma Superheated Core
    const coreMesh = new THREE.Mesh(new THREE.DodecahedronGeometry(1.8, 0), magmaGlowMat);
    coreMesh.position.set(0, 2.5, 1.8);

    addRunningLights(root, 0xff5a00, [[6.0, 0.14, 0, 2.95, 4.65], [6.0, 0.14, 0, -0.45, 4.65], [0.14, 3.2, -3.05, 1.25, 4.65], [0.14, 3.2, 3.05, 1.25, 4.65]]);
    root.add(head, plow, ventL, ventR, leftTurretGroup, rightTurretGroup, coreMesh);

    return {
      root,
      bossId: BossId.CERBERUS_TRAIN,
      leftGenGroup: leftTurretGroup,
      rightGenGroup: rightTurretGroup,
      leftDome: leftShield,
      rightDome: rightShield,
      coreMesh,
      maxGenHealth: 20,
      maxCoreHealth: 50
    };
  }

  // ==========================================================================
  // 4. CHRONOS CORE (Sector 4 & 8)
  // ==========================================================================
  static _buildChronosCore() {
    const root = new THREE.Group();

    const chromeMat = armour(0x050011);
    const singularityMat = createSingularityMaterial(0xff0055, 0x00ffff);
    shaderRegistry.register(singularityMat);

    // Hypercube Singularity Core
    const coreMesh = new THREE.Mesh(new THREE.BoxGeometry(3.6, 3.6, 3.6), chromeMat);
    const innerEventHorizon = new THREE.Mesh(new THREE.SphereGeometry(2.4, 18, 14), singularityMat);
    coreMesh.add(innerEventHorizon);

    // Counter-Rotating Chronos Accretion Rings
    const ringGeoA = new THREE.TorusGeometry(5.2, 0.22, 8, 32);
    const ringA = new THREE.Mesh(ringGeoA, new THREE.MeshBasicMaterial({ color: 0xff007f }));
    const ringGeoB = new THREE.TorusGeometry(6.6, 0.22, 8, 32);
    const ringB = new THREE.Mesh(ringGeoB, new THREE.MeshBasicMaterial({ color: 0x00ffff }));

    // Satellite Focus Nodes (Left & Right Generators)
    const leftNodeGroup = new THREE.Group();
    leftNodeGroup.position.set(-6.5, 0, 0);
    const leftNodeMesh = new THREE.Mesh(new THREE.OctahedronGeometry(1.4, 0), chromeMat);
    const leftNodeDome = new THREE.Mesh(new THREE.SphereGeometry(1.8, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffaa00, wireframe: true, transparent: true, opacity: 0.7 }));
    leftNodeGroup.add(leftNodeMesh, leftNodeDome);

    const rightNodeGroup = new THREE.Group();
    rightNodeGroup.position.set(6.5, 0, 0);
    const rightNodeMesh = new THREE.Mesh(new THREE.OctahedronGeometry(1.4, 0), chromeMat);
    const rightNodeDome = new THREE.Mesh(new THREE.SphereGeometry(1.8, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffaa00, wireframe: true, transparent: true, opacity: 0.7 }));
    rightNodeGroup.add(rightNodeMesh, rightNodeDome);

    root.add(coreMesh, ringA, ringB, leftNodeGroup, rightNodeGroup);

    return {
      root,
      bossId: BossId.CHRONOS_CORE,
      ringA,
      ringB,
      leftGenGroup: leftNodeGroup,
      rightGenGroup: rightNodeGroup,
      leftDome: leftNodeDome,
      rightDome: rightNodeDome,
      coreMesh,
      maxGenHealth: 22,
      maxCoreHealth: 55
    };
  }
}
