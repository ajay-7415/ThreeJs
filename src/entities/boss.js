/**
 * CYBERDRIVE 2099 - Mega Cyber Dreadnought Boss Encounter (Sector Climax)
 * GEMINI.md Top 1% Standard Architecture
 * - 100% Procedural geometry: Titanium superstructure, dual shield generators, plasma reactor core
 * - Zero hot-path allocations: Module scratch objects & pooled boss plasma bolts
 * - Multi-phase AI combat loop:
 *     Phase 1: Dual Shield Generators active with alternating twin plasma barrages
 *     Phase 2: Generators destroyed -> Reactor Core exposed, Sweeping Annihilation Beam & Overdrive
 *     Destruction: Multi-stage secondary explosion sequence, slow-motion hit stop, massive rewards
 * - Follows 3D track curve, elevation hills & banking roll dynamically
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { trackManager } from './track.js';
import { particleSystem } from './particles.js';
import { proceduralAudio } from '../audio/synthAudio.js';

export const BossState = {
  INACTIVE: 'INACTIVE',
  WARPING_IN: 'WARPING_IN',
  PHASE_1: 'PHASE_1',
  PHASE_2: 'PHASE_2',
  DYING: 'DYING'
};

// Module Scratch Objects (§1.2 Zero Hot-Path Allocation)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

class BossManager {
  constructor() {
    this.root = new THREE.Group();
    this.root.visible = false;

    this.state = BossState.INACTIVE;

    // Transform & Motion
    this.position = new THREE.Vector3(0, 6, -100);
    this.rotation = new THREE.Euler(0, 0, 0);
    this.targetZDistance = 78; // Stays ~78m ahead of player
    this.lateralSwayTimer = 0;
    this.swayAmplitude = 8.5;

    // Health Pools
    this.maxGenHealth = 15;
    this.leftGenHealth = 15;
    this.rightGenHealth = 15;
    this.maxCoreHealth = 40;
    this.coreHealth = 40;

    // Combat Timers
    this.attackTimer = 0;
    this.chargeTimer = 0;
    this.isCharging = false;
    this.chargeTargetLanes = [-5, 5];

    // Annihilation Beam (Phase 2)
    this.sweepTimer = 0;
    this.isSweeping = false;
    this.sweepProgress = 0;
    this.sweepDir = 1;

    // Death Sequence
    this.deathTimer = 0;
    this.deathDuration = 3.2;
    this.nextExplosionTimer = 0;

    // Boss Plasma Bolts Pool (Pre-allocated §1.2)
    this.bolts = [];
    this.MAX_BOLTS = 16;

    // Pre-allocated Collider Descriptors (§1.2 Zero Hot-Path Allocation)
    this._colliderLeft = { part: 'left_gen', x: 0, y: 0, z: 0, radius: 3.2 };
    this._colliderRight = { part: 'right_gen', x: 0, y: 0, z: 0, radius: 3.2 };
    this._colliderCore = { part: 'core', x: 0, y: 0, z: 0, radius: 3.2 };
    this._activeColliders = [];

    this._buildProceduralModel();
    this._allocateProjectiles();
  }

  _buildProceduralModel() {
    // 1. Materials
    this.hullMat = new THREE.MeshStandardMaterial({
      color: 0x080f1d,
      metalness: 0.88,
      roughness: 0.25,
      flatShading: true
    });

    this.armorPlateMat = new THREE.MeshStandardMaterial({
      color: 0x142038,
      metalness: 0.92,
      roughness: 0.2,
      flatShading: true
    });

    this.glowRedMat = new THREE.MeshBasicMaterial({
      color: 0xff0044
    });

    this.glowCyanMat = new THREE.MeshBasicMaterial({
      color: 0x00ffff
    });

    this.coreMat = new THREE.MeshBasicMaterial({
      color: 0xff0055
    });

    this.shieldDomeMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      wireframe: true,
      transparent: true,
      opacity: 0.65
    });

    // 2. Main Central Hull Superstructure
    const mainHullGeo = new THREE.BoxGeometry(7, 2.4, 18);
    const mainHull = new THREE.Mesh(mainHullGeo, this.hullMat);
    mainHull.position.set(0, 0, 0);
    this.root.add(mainHull);

    // Forward Command Nose
    const noseGeo = new THREE.ConeGeometry(3.5, 9, 4);
    noseGeo.rotateX(Math.PI / 2);
    const nose = new THREE.Mesh(noseGeo, this.armorPlateMat);
    nose.position.set(0, 0, -11.5);
    nose.scale.set(1, 0.45, 1);
    this.root.add(nose);

    // Command Visor (Glowing Crimson Strip)
    const visorGeo = new THREE.BoxGeometry(4.2, 0.35, 1.2);
    const visor = new THREE.Mesh(visorGeo, this.glowRedMat);
    visor.position.set(0, 0.9, -7.5);
    this.root.add(visor);

    // Heavy Angled Wings / Pylons
    const wingGeo = new THREE.BoxGeometry(11, 0.8, 10);
    const leftWing = new THREE.Mesh(wingGeo, this.hullMat);
    leftWing.position.set(-8.5, 0.2, 1);
    leftWing.rotation.z = -0.08;
    this.root.add(leftWing);

    const rightWing = new THREE.Mesh(wingGeo, this.hullMat);
    rightWing.position.set(8.5, 0.2, 1);
    rightWing.rotation.z = 0.08;
    this.root.add(rightWing);

    // 3. Shield Generators (Left & Right)
    this.leftGenGroup = new THREE.Group();
    this.leftGenGroup.position.set(-10.5, 1.4, 1);
    this.root.add(this.leftGenGroup);

    this.rightGenGroup = new THREE.Group();
    this.rightGenGroup.position.set(10.5, 1.4, 1);
    this.root.add(this.rightGenGroup);

    const pylonBaseGeo = new THREE.CylinderGeometry(1.6, 2.0, 1.5, 6);
    const pylonCrystalGeo = new THREE.OctahedronGeometry(1.2, 1);
    const shieldSphereGeo = new THREE.SphereGeometry(2.2, 12, 10);

    // Left Gen Components
    const leftBase = new THREE.Mesh(pylonBaseGeo, this.armorPlateMat);
    this.leftGenCrystal = new THREE.Mesh(pylonCrystalGeo, this.glowCyanMat);
    this.leftShieldSphere = new THREE.Mesh(shieldSphereGeo, this.shieldDomeMat);
    this.leftGenGroup.add(leftBase, this.leftGenCrystal, this.leftShieldSphere);

    // Right Gen Components
    const rightBase = new THREE.Mesh(pylonBaseGeo, this.armorPlateMat);
    this.rightGenCrystal = new THREE.Mesh(pylonCrystalGeo, this.glowCyanMat);
    this.rightShieldSphere = new THREE.Mesh(shieldSphereGeo, this.shieldDomeMat);
    this.rightGenGroup.add(rightBase, this.rightGenCrystal, this.rightShieldSphere);

    // 4. Central Reactor Core & Barrier Shield
    this.coreGroup = new THREE.Group();
    this.coreGroup.position.set(0, 1.5, 3.5);
    this.root.add(this.coreGroup);

    const coreGeo = new THREE.IcosahedronGeometry(1.9, 1);
    this.coreMesh = new THREE.Mesh(coreGeo, this.coreMat);
    this.coreGroup.add(this.coreMesh);

    // Impenetrable Core Barrier Dome (Down only when both generators fall)
    const coreDomeGeo = new THREE.SphereGeometry(2.8, 16, 12);
    this.coreBarrierMesh = new THREE.Mesh(coreDomeGeo, new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      wireframe: true,
      transparent: true,
      opacity: 0.8
    }));
    this.coreGroup.add(this.coreBarrierMesh);

    // 5. Heavy Forward Plasma Turrets & Warning Guide Lasers
    const turretGeo = new THREE.CylinderGeometry(0.5, 0.65, 3.2, 8);
    turretGeo.rotateX(Math.PI / 2);

    this.leftTurret = new THREE.Mesh(turretGeo, this.armorPlateMat);
    this.leftTurret.position.set(-4.5, -0.9, 4);
    this.root.add(this.leftTurret);

    this.rightTurret = new THREE.Mesh(turretGeo, this.armorPlateMat);
    this.rightTurret.position.set(4.5, -0.9, 4);
    this.root.add(this.rightTurret);

    // Warning Aiming Guide Beams (Faint red lines aimed toward player)
    const guideGeo = new THREE.CylinderGeometry(0.04, 0.04, 90, 4);
    guideGeo.rotateX(Math.PI / 2);
    const guideMat = new THREE.MeshBasicMaterial({
      color: 0xff0033,
      transparent: true,
      opacity: 0.0
    });

    this.leftGuideBeam = new THREE.Mesh(guideGeo, guideMat);
    this.leftGuideBeam.position.set(-4.5, -0.9, 48);
    this.leftGuideBeam.visible = false;
    this.root.add(this.leftGuideBeam);

    this.rightGuideBeam = new THREE.Mesh(guideGeo, guideMat.clone());
    this.rightGuideBeam.position.set(4.5, -0.9, 48);
    this.rightGuideBeam.visible = false;
    this.root.add(this.rightGuideBeam);

    // 6. Sweeping Annihilation Laser Beam (Phase 2)
    const sweepBeamGeo = new THREE.CylinderGeometry(0.35, 0.35, 110, 8);
    sweepBeamGeo.rotateX(Math.PI / 2);
    this.sweepBeamMat = new THREE.MeshBasicMaterial({
      color: 0xff0044,
      transparent: true,
      opacity: 0.0
    });
    this.sweepBeam = new THREE.Mesh(sweepBeamGeo, this.sweepBeamMat);
    this.sweepBeam.position.set(0, -0.8, 55);
    this.sweepBeam.visible = false;
    this.root.add(this.sweepBeam);
  }

  _allocateProjectiles() {
    const boltGeo = new THREE.SphereGeometry(0.75, 8, 8);
    const boltMat = new THREE.MeshBasicMaterial({ color: 0xff0044 });

    for (let i = 0; i < this.MAX_BOLTS; i++) {
      const mesh = new THREE.Mesh(boltGeo, boltMat);
      mesh.visible = false;
      this.root.add(mesh);

      this.bolts.push({
        mesh,
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        radius: 1.1,
        life: 0
      });
    }
  }

  spawn(startZ) {
    this.state = BossState.WARPING_IN;
    this.position.set(0, 22, startZ - 90);
    this.root.position.copy(this.position);
    this.root.visible = true;

    // Reset Health
    this.leftGenHealth = this.maxGenHealth;
    this.rightGenHealth = this.maxGenHealth;
    this.coreHealth = this.maxCoreHealth;

    // Reset Components Visibility & State
    this.leftGenGroup.visible = true;
    this.rightGenGroup.visible = true;
    this.leftShieldSphere.visible = true;
    this.rightShieldSphere.visible = true;
    this.coreBarrierMesh.visible = true;
    if (this.leftGenCrystal) this.leftGenCrystal.material = this.glowCyanMat;
    if (this.rightGenCrystal) this.rightGenCrystal.material = this.glowCyanMat;
    if (this.coreMesh) this.coreMesh.material.color.setHex(0xff0055);

    this.attackTimer = 2.0;
    this.chargeTimer = 0;
    this.isCharging = false;
    this.isSweeping = false;
    this.sweepTimer = 3.5;
    this.deathTimer = 0;

    // Broadcast Boss Appearance Events
    eventBus.emit(Events.BOSS_SPAWN, {
      name: 'OMEGA-7 CYBER DREADNOUGHT',
      phase: 1
    });

    eventBus.emit(Events.BOSS_UPDATE, {
      leftGenPct: 100,
      rightGenPct: 100,
      corePct: 100,
      phase: 1
    });

    proceduralAudio.playAlarmSiren?.();
  }

  reset() {
    this.state = BossState.INACTIVE;
    this.root.visible = false;

    // Hide warning beams
    if (this.leftGuideBeam) this.leftGuideBeam.visible = false;
    if (this.rightGuideBeam) this.rightGuideBeam.visible = false;
    if (this.sweepBeam) this.sweepBeam.visible = false;

    // Deactivate all bolts
    for (let i = 0; i < this.bolts.length; i++) {
      this.bolts[i].active = false;
      this.bolts[i].mesh.visible = false;
    }
  }

  takeDamage(part, amount = 1) {
    if (this.state === BossState.INACTIVE || this.state === BossState.DYING) return;

    if (part === 'left_gen' && this.leftGenHealth > 0) {
      this.leftGenHealth = Math.max(0, this.leftGenHealth - amount);
      particleSystem.spawnExplosion(this.leftGenGroup.position.x + this.position.x, this.position.y + 1.4, this.position.z, 8);
      proceduralAudio.playBossHit?.();

      if (this.leftGenHealth === 0) {
        this.leftShieldSphere.visible = false;
        this.leftGenCrystal.material = this.glowRedMat;
        particleSystem.spawnExplosion(this.leftGenGroup.position.x + this.position.x, this.position.y + 1.4, this.position.z, 35);
        eventBus.emit(Events.SHAKE_CAMERA, 0.45);
        this._checkPhaseTransition();
      }
    } else if (part === 'right_gen' && this.rightGenHealth > 0) {
      this.rightGenHealth = Math.max(0, this.rightGenHealth - amount);
      particleSystem.spawnExplosion(this.rightGenGroup.position.x + this.position.x, this.position.y + 1.4, this.position.z, 8);
      proceduralAudio.playBossHit?.();

      if (this.rightGenHealth === 0) {
        this.rightShieldSphere.visible = false;
        this.rightGenCrystal.material = this.glowRedMat;
        particleSystem.spawnExplosion(this.rightGenGroup.position.x + this.position.x, this.position.y + 1.4, this.position.z, 35);
        eventBus.emit(Events.SHAKE_CAMERA, 0.45);
        this._checkPhaseTransition();
      }
    } else if (part === 'core') {
      // Core can ONLY be damaged if both generators are down
      if (this.leftGenHealth > 0 || this.rightGenHealth > 0) {
        // Shield ricochet spark
        particleSystem.spawnExplosion(this.position.x, this.position.y + 1.5, this.position.z + 3.5, 4);
        return;
      }

      this.coreHealth = Math.max(0, this.coreHealth - amount);
      particleSystem.spawnExplosion(this.position.x, this.position.y + 1.5, this.position.z + 3.5, 12);
      proceduralAudio.playBossHit?.();

      if (this.coreHealth === 0) {
        this._triggerDeath();
      }
    }

    // Emit live HUD percentages
    eventBus.emit(Events.BOSS_UPDATE, {
      leftGenPct: Math.round((this.leftGenHealth / this.maxGenHealth) * 100),
      rightGenPct: Math.round((this.rightGenHealth / this.maxGenHealth) * 100),
      corePct: Math.round((this.coreHealth / this.maxCoreHealth) * 100),
      phase: (this.leftGenHealth === 0 && this.rightGenHealth === 0) ? 2 : 1
    });
  }

  _checkPhaseTransition() {
    if (this.leftGenHealth === 0 && this.rightGenHealth === 0 && this.state === BossState.PHASE_1) {
      this.state = BossState.PHASE_2;
      this.coreBarrierMesh.visible = false; // Barrier vanishes!
      this.coreMesh.material.color.setHex(0xff0000);
      eventBus.emit(Events.SHAKE_CAMERA, 0.7);
      eventBus.emit(Events.BOSS_WARNING, 'SHIELDS DOWN // OVERDRIVE ANNIHILATOR ENGAGED');
    }
  }

  _triggerDeath() {
    this.state = BossState.DYING;
    this.deathTimer = 0;
    this.nextExplosionTimer = 0.05;

    // Turn off guide beams & sweep
    if (this.leftGuideBeam) this.leftGuideBeam.visible = false;
    if (this.rightGuideBeam) this.rightGuideBeam.visible = false;
    if (this.sweepBeam) this.sweepBeam.visible = false;
    this.isSweeping = false;

    eventBus.emit(Events.SHAKE_CAMERA, 0.9);
    proceduralAudio.playBossExplosion?.(true);
  }

  update(dt, playerX, playerY, playerZ) {
    if (this.state === BossState.INACTIVE) return;

    // 1. Alignment with Track Elevation & Curvature
    const trackTransform = trackManager.getTrackTransform(this.position.z);

    // Micro-rotations of crystals & core
    this.leftGenCrystal.rotation.y += dt * 3.5;
    this.rightGenCrystal.rotation.y += dt * 3.5;
    this.coreMesh.rotation.y += dt * 4.0;
    this.coreMesh.rotation.z += dt * 2.0;

    // --- State-Specific Behavior ---
    if (this.state === BossState.WARPING_IN) {
      // Descend into position ahead of player
      const targetZ = playerZ - this.targetZDistance;
      this.position.z += (targetZ - this.position.z) * 0.08;
      this.position.y += (trackTransform.y + 4.8 - this.position.y) * 0.08;
      this.position.x += (trackTransform.x - this.position.x) * 0.08;

      if (Math.abs(this.position.y - (trackTransform.y + 4.8)) < 0.6) {
        this.state = BossState.PHASE_1;
        eventBus.emit(Events.SHAKE_CAMERA, 0.5);
      }
    } else if (this.state === BossState.PHASE_1 || this.state === BossState.PHASE_2) {
      // Match player forward progression smoothly
      const targetZ = playerZ - this.targetZDistance;
      this.position.z = targetZ;

      // Follow track elevation with a 4.5m hover height
      this.position.y = trackTransform.y + 4.5;

      // Lateral Swaying across track
      this.lateralSwayTimer += dt * 0.85;
      const swayOffset = Math.sin(this.lateralSwayTimer) * this.swayAmplitude;
      this.position.x = trackTransform.x + swayOffset;

      // Roll and pitch to match track banking
      this.root.rotation.z = trackTransform.roll * 0.8;
      this.root.rotation.x = trackTransform.pitch * 0.8;
      this.root.rotation.y = Math.cos(this.lateralSwayTimer) * 0.08;

      // AI Attacks
      this._updateCombatAI(dt, playerX, playerY, playerZ);
    } else if (this.state === BossState.DYING) {
      // Cascading destruction sequence
      this.deathTimer += dt;
      this.nextExplosionTimer -= dt;

      // Secondary explosions across wings and superstructure
      if (this.nextExplosionTimer <= 0) {
        const rx = (Math.random() - 0.5) * 18;
        const ry = (Math.random() - 0.5) * 5;
        const rz = (Math.random() - 0.5) * 14;
        particleSystem.spawnExplosion(this.position.x + rx, this.position.y + ry, this.position.z + rz, 25);
        eventBus.emit(Events.SHAKE_CAMERA, 0.35);
        this.nextExplosionTimer = 0.12 + Math.random() * 0.15;
      }

      // Tilts and sinks into track
      this.root.rotation.z += dt * 0.4;
      this.root.rotation.x -= dt * 0.3;
      this.position.y -= dt * 3.5;

      if (this.deathTimer >= this.deathDuration) {
        // Final Nuclear Plasma Detonation
        particleSystem.spawnExplosion(this.position.x, this.position.y, this.position.z, 120);
        eventBus.emit(Events.SHAKE_CAMERA, 1.0);
        eventBus.emit(Events.BOSS_DEFEATED, {
          scoreBonus: 10000,
          creditsBonus: 150
        });

        this.reset();
        return;
      }
    }

    // Apply Root Transform
    this.root.position.copy(this.position);

    // 2. Update Boss Plasma Projectiles
    this._updateProjectiles(dt, playerZ);
  }

  _updateCombatAI(dt, playerX, playerY, playerZ) {
    this.attackTimer -= dt;

    // --- A. Twin Plasma Cannons Telegraph & Fire ---
    if (!this.isCharging && this.attackTimer <= 0.8) {
      // Start Telegraphing with Red Warning Guide Beams
      this.isCharging = true;
      if (this.leftGuideBeam) {
        this.leftGuideBeam.visible = true;
        this.leftGuideBeam.material.opacity = 0.45;
      }
      if (this.rightGuideBeam) {
        this.rightGuideBeam.visible = true;
        this.rightGuideBeam.material.opacity = 0.45;
      }
    }

    if (this.attackTimer <= 0) {
      // Fire Twin Plasma Bursts
      this._fireBolt(-4.5, -0.9, 5, (playerX - this.position.x) * 0.15, 68);
      this._fireBolt(4.5, -0.9, 5, (playerX - this.position.x) * 0.15, 68);

      if (this.state === BossState.PHASE_2) {
        // Extra volley in Phase 2
        this._fireBolt(0, 0.2, 5, (playerX - this.position.x) * 0.25, 78);
      }

      // Hide Guides & Reset
      this.isCharging = false;
      if (this.leftGuideBeam) this.leftGuideBeam.visible = false;
      if (this.rightGuideBeam) this.rightGuideBeam.visible = false;
      this.attackTimer = this.state === BossState.PHASE_2 ? 1.8 : 2.5;
    }

    // --- B. Phase 2 Sweeping Annihilation Laser ---
    if (this.state === BossState.PHASE_2) {
      this.sweepTimer -= dt;

      if (!this.isSweeping && this.sweepTimer <= 1.0) {
        // Warning glow before sweep
        this.sweepBeam.visible = true;
        this.sweepBeamMat.opacity = 0.25;
      }

      if (!this.isSweeping && this.sweepTimer <= 0) {
        this.isSweeping = true;
        this.sweepProgress = 0;
        this.sweepDir = Math.random() > 0.5 ? 1 : -1;
        this.sweepBeamMat.opacity = 0.95;
        proceduralAudio.playBossLaserSweep?.();
      }

      if (this.isSweeping) {
        this.sweepProgress += dt * 0.65; // ~1.5s sweep across track
        const angle = (this.sweepProgress * 2 - 1) * this.sweepDir * 0.28;
        this.sweepBeam.rotation.y = angle;

        if (this.sweepProgress >= 1.0) {
          this.isSweeping = false;
          this.sweepBeam.visible = false;
          this.sweepTimer = 4.2;
        }
      }
    }
  }

  _fireBolt(relX, relY, relZ, aimVx, boltSpeed) {
    for (let i = 0; i < this.bolts.length; i++) {
      const b = this.bolts[i];
      if (!b.active) {
        b.active = true;
        b.x = this.position.x + relX;
        b.y = this.position.y + relY;
        b.z = this.position.z + relZ;
        b.vx = aimVx;
        b.vy = 0;
        b.vz = boltSpeed; // Moving backwards towards player (+Z relative to boss)
        b.life = 2.8;

        b.mesh.position.set(b.x, b.y, b.z);
        b.mesh.visible = true;
        break;
      }
    }
  }

  _updateProjectiles(dt, playerZ) {
    for (let i = 0; i < this.bolts.length; i++) {
      const b = this.bolts[i];
      if (!b.active) continue;

      b.z += b.vz * dt;
      b.x += b.vx * dt;
      b.mesh.position.set(b.x, b.y, b.z);

      b.life -= dt;
      if (b.life <= 0 || b.z > playerZ + 20) {
        b.active = false;
        b.mesh.visible = false;
      }
    }
  }

  // Get World Collision Spheres for Projectile Hit-Testing (§1.2 & §4.2 Zero Allocation)
  getColliders() {
    this._activeColliders.length = 0;
    if (this.state === BossState.INACTIVE || this.state === BossState.DYING) {
      return this._activeColliders;
    }

    if (this.leftGenHealth > 0) {
      this._colliderLeft.x = this.position.x - 10.5;
      this._colliderLeft.y = this.position.y + 1.4;
      this._colliderLeft.z = this.position.z + 1;
      this._activeColliders.push(this._colliderLeft);
    }

    if (this.rightGenHealth > 0) {
      this._colliderRight.x = this.position.x + 10.5;
      this._colliderRight.y = this.position.y + 1.4;
      this._colliderRight.z = this.position.z + 1;
      this._activeColliders.push(this._colliderRight);
    }

    // Core Collider (Always checkable: shield absorbs if gens alive)
    this._colliderCore.x = this.position.x;
    this._colliderCore.y = this.position.y + 1.5;
    this._colliderCore.z = this.position.z + 3.5;
    this._activeColliders.push(this._colliderCore);

    return this._activeColliders;
  }
}

export const bossManager = new BossManager();
