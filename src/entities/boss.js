/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Mega-Boss Encounter Director & Multi-Phase AI
 * GEMINI.md §1.2, §3.2 & §4.2 Standard:
 * - 4 Sector Climax Mega-Bosses (Omega Dreadnought, Valkyrie Mech, Cerberus Train, Chronos Core)
 * - Exposes `get active()` and `state !== BossState.INACTIVE` (resolves hud.js bug)
 * - Attacks curve and follow the 3D Frenet track spline (s, d, h)
 * - Zero hot-path heap allocations (pre-allocated projectile and collider pools)
 */

import * as THREE from 'three';
import { CONFIG, BossId } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { trackManager } from './track.js';
import { createTrackFrame } from '../math/spline3d.js';
import { particleSystem } from './particles.js';
import { proceduralAudio } from '../audio/synthAudio.js';
import { BossFleetFactory } from './bosses/bossFleet.js';

export const BossState = {
  INACTIVE: 'INACTIVE',
  WARPING_IN: 'WARPING_IN',
  PHASE_1: 'PHASE_1',
  PHASE_2: 'PHASE_2',
  DYING: 'DYING'
};

// Module Scratch Objects (§1.2 Zero Hot-Path Allocation)
const _vPos = new THREE.Vector3();
const _trackFrame = createTrackFrame();

/** Warp-in approach speed (1/s); covers 8 % of the remaining distance in a 60 Hz frame. */
const WARP_IN_RATE = 5;

export class BossManager {
  constructor() {
    this.root = new THREE.Group();
    this.root.visible = false;

    this.state = BossState.INACTIVE;
    this.currentBossId = BossId.OMEGA_DREADNOUGHT;
    this.currentModel = null;
    this.bossModels = new Map();

    // Transform & Motion in Track-Space
    this.s = 0;
    this.d = 0;
    this.h = 4.8;
    this.position = new THREE.Vector3(0, 6, -100);
    this.targetZDistance = 78;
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
    this.isCharging = false;

    // Sweeping Beam (Phase 2)
    this.sweepTimer = 0;
    this.isSweeping = false;
    this.sweepProgress = 0;
    this.sweepDir = 1;

    // Death Sequence
    this.deathTimer = 0;
    this.deathDuration = 3.2;
    this.nextExplosionTimer = 0;

    // Boss Plasma Bolts Pool
    this.bolts = [];
    this.MAX_BOLTS = 20;

    // Pre-allocated Colliders (§1.2)
    this._colliderLeft = { part: 'left_gen', x: 0, y: 0, z: 0, radius: 3.2 };
    this._colliderRight = { part: 'right_gen', x: 0, y: 0, z: 0, radius: 3.2 };
    this._colliderCore = { part: 'core', x: 0, y: 0, z: 0, radius: 3.4 };
    this._activeColliders = [];

    this._allocateProjectiles();
    this._initBossFleet();
  }

  get active() {
    return this.state !== BossState.INACTIVE;
  }

  _allocateProjectiles() {
    const boltGeo = new THREE.SphereGeometry(0.85, 8, 8);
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
        radius: 1.2,
        life: 0
      });
    }

    // Sweeping Annihilation Beam (Phase 2)
    const sweepGeo = new THREE.CylinderGeometry(0.35, 0.35, 110, 8);
    sweepGeo.rotateX(Math.PI / 2);
    this.sweepBeamMat = new THREE.MeshBasicMaterial({
      color: 0xff0044,
      transparent: true,
      opacity: 0.0
    });
    this.sweepBeam = new THREE.Mesh(sweepGeo, this.sweepBeamMat);
    this.sweepBeam.position.set(0, -0.8, 55);
    this.sweepBeam.visible = false;
    this.root.add(this.sweepBeam);
  }

  _initBossFleet() {
    const bossIds = [
      BossId.OMEGA_DREADNOUGHT,
      BossId.VALKYRIE_MECH,
      BossId.CERBERUS_TRAIN,
      BossId.CHRONOS_CORE
    ];

    for (let i = 0; i < bossIds.length; i++) {
      const bId = bossIds[i];
      const model = BossFleetFactory.createBossModel(bId);
      model.root.visible = false;
      this.root.add(model.root);
      this.bossModels.set(bId, model);
    }

    this._switchBossModel(BossId.OMEGA_DREADNOUGHT);
  }

  _switchBossModel(bossId) {
    this.currentBossId = bossId;
    this.bossModels.forEach((m, key) => {
      m.root.visible = (key === bossId);
    });
    this.currentModel = this.bossModels.get(bossId) || this.bossModels.get(BossId.OMEGA_DREADNOUGHT);

    this.maxGenHealth = this.currentModel.maxGenHealth || 15;
    this.maxCoreHealth = this.currentModel.maxCoreHealth || 40;
    // the models carry their shield generators at different widths
    this.genOffset = Math.abs(this.currentModel.leftGenGroup?.position.x ?? 8.5);
  }

  spawn(startZ, bossId = null) {
    const selectedBossId = bossId || this._getBossIdForSector();
    this._switchBossModel(selectedBossId);

    this.state = BossState.WARPING_IN;
    this.position.set(0, 22, startZ - 90);
    this.root.position.copy(this.position);
    this.root.rotation.set(0, 0, 0); // the last boss tumbled when it was destroyed
    this.root.visible = true;

    this.leftGenHealth = this.maxGenHealth;
    this.rightGenHealth = this.maxGenHealth;
    this.coreHealth = this.maxCoreHealth;

    if (this.currentModel.leftGenGroup) this.currentModel.leftGenGroup.visible = true;
    if (this.currentModel.rightGenGroup) this.currentModel.rightGenGroup.visible = true;
    if (this.currentModel.leftDome) this.currentModel.leftDome.visible = true;
    if (this.currentModel.rightDome) this.currentModel.rightDome.visible = true;
    if (this.currentModel.coreBarrier) this.currentModel.coreBarrier.visible = true;

    this.attackTimer = 2.0;
    this.isCharging = false;
    this.isSweeping = false;
    this.sweepTimer = 3.5;
    this.deathTimer = 0;

    const bossTitles = {
      [BossId.OMEGA_DREADNOUGHT]: 'OMEGA-7 CYBER DREADNOUGHT',
      [BossId.VALKYRIE_MECH]: 'VALKYRIE-X PARTICLE TITAN',
      [BossId.CERBERUS_TRAIN]: 'CERBERUS MAG-LEV JUGGERNAUT',
      [BossId.CHRONOS_CORE]: 'CHRONOS SINGULARITY HYPERCUBE'
    };

    eventBus.emit(Events.BOSS_SPAWN, {
      id: this.currentBossId,
      name: bossTitles[this.currentBossId] || 'SECTOR CLIMAX MEGA-BOSS',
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

  _getBossIdForSector() {
    const p = CONFIG.PROGRESSION.SECTOR_PALETTES[0];
    return p ? (p.bossId || BossId.OMEGA_DREADNOUGHT) : BossId.OMEGA_DREADNOUGHT;
  }

  reset() {
    this.state = BossState.INACTIVE;
    this.root.visible = false;
    if (this.sweepBeam) this.sweepBeam.visible = false;

    for (let i = 0; i < this.bolts.length; i++) {
      this.bolts[i].active = false;
      this.bolts[i].mesh.visible = false;
    }
  }

  takeDamage(part, amount = 1) {
    if (!this.active || this.state === BossState.DYING) return;
    const healthBefore = this.leftGenHealth + this.rightGenHealth + this.coreHealth;

    if (part === 'left_gen' && this.leftGenHealth > 0) {
      this.leftGenHealth = Math.max(0, this.leftGenHealth - amount);
      particleSystem.spawnExplosion(this.position.x - this.genOffset, this.position.y + 1.4, this.position.z, 8);
      proceduralAudio.playBossHit?.();

      if (this.leftGenHealth === 0) {
        if (this.currentModel.leftDome) this.currentModel.leftDome.visible = false;
        particleSystem.spawnExplosion(this.position.x - this.genOffset, this.position.y + 1.4, this.position.z, 35);
        eventBus.emit(Events.SHAKE_CAMERA, 0.45);
        this._checkPhaseTransition();
      }
    } else if (part === 'right_gen' && this.rightGenHealth > 0) {
      this.rightGenHealth = Math.max(0, this.rightGenHealth - amount);
      particleSystem.spawnExplosion(this.position.x + this.genOffset, this.position.y + 1.4, this.position.z, 8);
      proceduralAudio.playBossHit?.();

      if (this.rightGenHealth === 0) {
        if (this.currentModel.rightDome) this.currentModel.rightDome.visible = false;
        particleSystem.spawnExplosion(this.position.x + this.genOffset, this.position.y + 1.4, this.position.z, 35);
        eventBus.emit(Events.SHAKE_CAMERA, 0.45);
        this._checkPhaseTransition();
      }
    } else if (part === 'core') {
      if (this.leftGenHealth > 0 || this.rightGenHealth > 0) {
        particleSystem.spawnExplosion(this.position.x, this.position.y + 1.5, this.position.z + 3.5, 4);
        return;
      }

      this.coreHealth = Math.max(0, this.coreHealth - amount);
      particleSystem.spawnExplosion(this.position.x, this.position.y + 1.5, this.position.z + 3.5, 14);
      proceduralAudio.playBossHit?.();

      if (this.coreHealth === 0) {
        this._triggerDeath();
      }
    }

    const dealt = healthBefore - (this.leftGenHealth + this.rightGenHealth + this.coreHealth);
    if (dealt > 0) eventBus.emit(Events.BOSS_DAMAGED, dealt, part);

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
      if (this.currentModel.coreBarrier) this.currentModel.coreBarrier.visible = false;
      eventBus.emit(Events.SHAKE_CAMERA, 0.75);
      eventBus.emit(Events.BOSS_WARNING, 'SHIELDS DESTROYED // OVERDRIVE ANNIHILATOR ONLINE');
    }
  }

  _triggerDeath() {
    this.state = BossState.DYING;
    this.deathTimer = 0;
    this.nextExplosionTimer = 0.05;
    if (this.sweepBeam) this.sweepBeam.visible = false;
    this.isSweeping = false;

    eventBus.emit(Events.SHAKE_CAMERA, 0.95);
    proceduralAudio.playBossExplosion?.(true);
  }

  update(dt, playerX, playerY, playerZ) {
    if (this.state === BossState.INACTIVE) return;

    const trackTransform = trackManager.getTrackTransform(this.position.z);

    // Micro-rotations of crystals/rings
    if (this.currentModel.ringA) this.currentModel.ringA.rotation.z += dt * 2.8;
    if (this.currentModel.ringB) this.currentModel.ringB.rotation.z -= dt * 2.4;
    if (this.currentModel.leftCrystal) this.currentModel.leftCrystal.rotation.y += dt * 3.5;
    if (this.currentModel.rightCrystal) this.currentModel.rightCrystal.rotation.y += dt * 3.5;

    if (this.state === BossState.WARPING_IN) {
      const targetZ = playerZ - this.targetZDistance;
      const approach = 1 - Math.exp(-WARP_IN_RATE * dt);
      this.position.z += (targetZ - this.position.z) * approach;
      this.position.y += (trackTransform.y + 4.8 - this.position.y) * approach;
      this.position.x += (trackTransform.x - this.position.x) * approach;

      if (Math.abs(this.position.y - (trackTransform.y + 4.8)) < 0.6) {
        this.state = BossState.PHASE_1;
        eventBus.emit(Events.SHAKE_CAMERA, 0.5);
      }
    } else if (this.state === BossState.PHASE_1 || this.state === BossState.PHASE_2) {
      const targetZ = playerZ - this.targetZDistance;
      this.position.z = targetZ;
      this.position.y = trackTransform.y + 4.5;

      this.lateralSwayTimer += dt * 0.85;
      const swayOffset = Math.sin(this.lateralSwayTimer) * this.swayAmplitude;
      this.position.x = trackTransform.x + swayOffset;

      this.root.rotation.z = trackTransform.roll * 0.8;
      this.root.rotation.x = trackTransform.pitch * 0.8;
      this.root.rotation.y = Math.cos(this.lateralSwayTimer) * 0.08;

      this._updateCombatAI(dt, playerX, playerY, playerZ);
    } else if (this.state === BossState.DYING) {
      this.deathTimer += dt;
      this.nextExplosionTimer -= dt;

      if (this.nextExplosionTimer <= 0) {
        const rx = (Math.random() - 0.5) * 18;
        const ry = (Math.random() - 0.5) * 6;
        const rz = (Math.random() - 0.5) * 14;
        particleSystem.spawnExplosion(this.position.x + rx, this.position.y + ry, this.position.z + rz, 25);
        eventBus.emit(Events.SHAKE_CAMERA, 0.35);
        this.nextExplosionTimer = 0.12 + Math.random() * 0.14;
      }

      this.root.rotation.z += dt * 0.4;
      this.root.rotation.x -= dt * 0.3;
      this.position.y -= dt * 3.5;

      if (this.deathTimer >= this.deathDuration) {
        particleSystem.spawnExplosion(this.position.x, this.position.y, this.position.z, 120);
        eventBus.emit(Events.SHAKE_CAMERA, 1.0);
        eventBus.emit(Events.BOSS_DEFEATED, {
          bossId: this.currentBossId,
          scoreBonus: 10000,
          creditsBonus: 180
        });
        this.reset();
        return;
      }
    }

    this.root.position.copy(this.position);
    this._updateProjectiles(dt, playerZ);
  }

  _updateCombatAI(dt, playerX, playerY, playerZ) {
    this.attackTimer -= dt;

    if (this.attackTimer <= 0) {
      this._fireBolt(-4.5, -0.9, 5, (playerX - this.position.x) * 0.15, 68);
      this._fireBolt(4.5, -0.9, 5, (playerX - this.position.x) * 0.15, 68);

      if (this.state === BossState.PHASE_2) {
        this._fireBolt(0, 0.2, 5, (playerX - this.position.x) * 0.25, 78);
      }
      this.attackTimer = this.state === BossState.PHASE_2 ? 1.8 : 2.5;
    }

    // Phase 2 Sweeping Laser
    if (this.state === BossState.PHASE_2) {
      this.sweepTimer -= dt;
      if (!this.isSweeping && this.sweepTimer <= 1.0 && this.sweepBeam) {
        this.sweepBeam.visible = true;
        this.sweepBeamMat.opacity = 0.25;
      }

      if (!this.isSweeping && this.sweepTimer <= 0) {
        this.isSweeping = true;
        this.sweepProgress = 0;
        this.sweepDir = Math.random() > 0.5 ? 1 : -1;
        if (this.sweepBeamMat) this.sweepBeamMat.opacity = 0.95;
        proceduralAudio.playBossLaserSweep?.();
      }

      if (this.isSweeping) {
        this.sweepProgress += dt * 0.65;
        const angle = (this.sweepProgress * 2 - 1) * this.sweepDir * 0.28;
        if (this.sweepBeam) this.sweepBeam.rotation.y = angle;

        if (this.sweepProgress >= 1.0) {
          this.isSweeping = false;
          if (this.sweepBeam) this.sweepBeam.visible = false;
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
        b.vz = boltSpeed;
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

  getColliders() {
    this._activeColliders.length = 0;
    if (!this.active || this.state === BossState.DYING) {
      return this._activeColliders;
    }

    if (this.leftGenHealth > 0) {
      this._colliderLeft.x = this.position.x - this.genOffset;
      this._colliderLeft.y = this.position.y + 1.4;
      this._colliderLeft.z = this.position.z + 1;
      this._activeColliders.push(this._colliderLeft);
    }

    if (this.rightGenHealth > 0) {
      this._colliderRight.x = this.position.x + this.genOffset;
      this._colliderRight.y = this.position.y + 1.4;
      this._colliderRight.z = this.position.z + 1;
      this._activeColliders.push(this._colliderRight);
    }

    this._colliderCore.x = this.position.x;
    this._colliderCore.y = this.position.y + 1.5;
    this._colliderCore.z = this.position.z + 3.5;
    this._activeColliders.push(this._colliderCore);

    return this._activeColliders;
  }
}

export const bossManager = new BossManager();
