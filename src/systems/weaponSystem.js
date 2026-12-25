/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Tactical Weapons & Projectile Ballistics Engine
 * GEMINI.md §1.2, §3.2, §4.2 & §4.3 Standard:
 * - Primary Weapons: Plasma Cannons, Hyper-Railgun, Tesla Arc Emitter
 * - Secondary Ordnance: Swarm Micro-Missiles, Kinetic Pulse Mines, Quantum Phase Lance
 * - Weapon Heat, Overheat Lockdown (2.2s), and Cooling Heatsinks
 * - 45m Target Lock-on Tracking for Homing Missiles
 * - Continuous Swept Line-Segment Hit-Testing via testSweptSegmentSphere (Zero Projectile Tunneling)
 * - Zero hot-path heap allocations: Pre-allocated object pools for all projectile types
 */

import * as THREE from 'three';
import { CONFIG, WeaponId } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { trackSpline, createTrackFrame } from '../math/spline3d.js';
import { createEnergyBeamMaterial, shaderRegistry } from '../graphics/shaders/shaderLibrary.js';

// Pre-allocated scratch vectors (§1.2)
const _vPos = new THREE.Vector3();
const _vPrevPos = new THREE.Vector3();
const _vTarget = new THREE.Vector3();
const _vDir = new THREE.Vector3();
/** Model-space forward axis of projectile meshes (read-only). */
const _V_FORWARD = Object.freeze(new THREE.Vector3(0, 0, -1));
const _trackFrame = createTrackFrame();

const MAX_PRIMARY_BOLTS = 48;
const MAX_SWARM_MISSILES = 16;
const MAX_PULSE_MINES = 8;
/** Seconds until one round for the second weapon is back. */
const AMMO_RELOAD_S = 15;

/** Metres from the middle of the road: `d` of a rival, `laneOffset` of traffic (its `x` is a world position). */
const laneOf = (target) => target.d ?? target.laneOffset ?? target.x;

export class WeaponSystem {
  constructor() {
    this.root = new THREE.Group();

    // Primary & Secondary Equipped Weapon IDs
    this.primaryWeaponId = WeaponId.PLASMA_CANNONS;
    this.secondaryWeaponId = WeaponId.SWARM_MISSILES;

    // Weapon Heat & Overheat Lockdown State
    this.heat = 0;              // 0 to 100%
    this.isOverheated = false;
    this.overheatTimer = 0;
    this.primaryCooldown = 0;
    this.secondaryCooldown = 0;
    this.secondaryAmmo = 6;
    this.maxSecondaryAmmo = 6;
    this.ammoReload = 0; // seconds since the last round came back

    // Target Lock-On State
    this.lockedTarget = null;
    this.lockProgress = 0;      // 0 to 100%
    this.lockRange = 55.0;      // Meters ahead along spline

    // Visual Materials
    this.plasmaMat = new THREE.MeshBasicMaterial({ color: 0x00ffff });
    this.railgunMat = new THREE.MeshBasicMaterial({ color: 0xff007f });
    this.arcMat = new THREE.MeshBasicMaterial({ color: 0x9933ff });
    this.missileBodyMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.9, roughness: 0.2 });
    this.missileGlowMat = new THREE.MeshBasicMaterial({ color: 0xffaa00 });
    this.mineBodyMat = new THREE.MeshStandardMaterial({ color: 0x374151, metalness: 0.85, roughness: 0.3 });
    this.mineGlowMat = new THREE.MeshBasicMaterial({ color: 0xff0044 });

    // Phase Lance Beam Mesh
    this.lanceMat = createEnergyBeamMaterial(0x00ff88, 0xffffff);
    shaderRegistry.register(this.lanceMat);
    const lanceGeo = new THREE.CylinderGeometry(0.35, 0.35, 140, 8);
    lanceGeo.rotateX(Math.PI / 2);
    lanceGeo.translate(0, 0, -70);
    this.lanceMesh = new THREE.Mesh(lanceGeo, this.lanceMat);
    this.lanceMesh.visible = false;
    this.root.add(this.lanceMesh);
    this.lanceActiveTimer = 0;
    this.lanceHitBoss = false; // this shot has already hurt the boss

    // Projectile Pools
    this.primaryPool = [];
    this.missilePool = [];
    this.minePool = [];

    this._allocateProjectilePools();
  }

  _allocateProjectilePools() {
    // 1. Primary Plasma & Railgun Bolts Pool
    const boltGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.8, 6);
    boltGeo.rotateX(Math.PI / 2);

    for (let i = 0; i < MAX_PRIMARY_BOLTS; i++) {
      const mesh = new THREE.Mesh(boltGeo, this.plasmaMat);
      mesh.visible = false;
      this.root.add(mesh);

      this.primaryPool.push({
        mesh,
        active: false,
        type: WeaponId.PLASMA_CANNONS,
        s: 0,
        d: 0,
        h: 0,
        prevS: 0,
        prevD: 0,
        prevH: 0,
        prevZ: 0, // world z before the last step
        speed: 200,
        damage: 1.0,
        piercing: false,
        chainRadius: 0,
        life: 0,
        radius: 0.45
      });
    }

    // 2. Swarm Micro-Missiles Pool
    const missileGeo = new THREE.ConeGeometry(0.18, 1.2, 6);
    missileGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < MAX_SWARM_MISSILES; i++) {
      const mesh = new THREE.Mesh(missileGeo, this.missileBodyMat);
      const glow = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 6), this.missileGlowMat);
      glow.position.set(0, 0, 0.6);
      mesh.add(glow);
      mesh.visible = false;
      this.root.add(mesh);

      this.missilePool.push({
        mesh,
        active: false,
        s: 0,
        d: 0,
        h: 0.5,
        prevS: 0,
        prevD: 0,
        prevH: 0.5,
        prevZ: 0,
        targetD: 0,
        speed: 155,
        damage: 3.5,
        homingRate: 4.8,
        life: 0,
        radius: 0.65
      });
    }

    // 3. Kinetic Pulse Mines Pool
    const mineGeo = new THREE.CylinderGeometry(0.42, 0.48, 0.22, 8);
    for (let i = 0; i < MAX_PULSE_MINES; i++) {
      const mesh = new THREE.Mesh(mineGeo, this.mineBodyMat);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.4, 8), this.mineGlowMat);
      ring.rotateX(-Math.PI / 2);
      ring.position.y = 0.12;
      mesh.add(ring);
      mesh.visible = false;
      this.root.add(mesh);

      this.minePool.push({
        mesh,
        active: false,
        s: 0,
        d: 0,
        h: 0.1,
        damage: 4.0,
        blastRadius: 6.5,
        armTimer: 0.4, // Brief delay before mine becomes active
        life: 25.0,
        radius: 0.8
      });
    }
  }

  setPrimaryWeapon(weaponId) {
    if (CONFIG.WEAPONS[weaponId] && CONFIG.WEAPONS[weaponId].slot === 'primary') {
      this.primaryWeaponId = weaponId;
      eventBus.emit(Events.WEAPON_SWITCH, 'primary', weaponId);
    }
  }

  setSecondaryWeapon(weaponId) {
    if (CONFIG.WEAPONS[weaponId] && CONFIG.WEAPONS[weaponId].slot === 'secondary') {
      this.secondaryWeaponId = weaponId;
      eventBus.emit(Events.WEAPON_SWITCH, 'secondary', weaponId);
    }
  }

  /**
   * The driver asks for a weapon: equips it if it is owned, and says so if it is not.
   * @returns {boolean} whether it was equipped
   */
  requestWeapon(slot, weaponId, isOwned) {
    if (!isOwned) {
      eventBus.emit(Events.FLOATING_TEXT, `${CONFIG.WEAPONS[weaponId]?.name ?? 'WEAPON'} LOCKED`, '#ff9900');
      return false;
    }
    if (slot === 'primary') this.setPrimaryWeapon(weaponId);
    else this.setSecondaryWeapon(weaponId);
    return true;
  }

  /**
   * Equips the next second weapon the driver owns and names it.
   * @param {(weaponId: string) => boolean} isOwned
   */
  cycleSecondary(isOwned) {
    const owned = Object.values(WeaponId).filter((id) => CONFIG.WEAPONS[id].slot === 'secondary' && isOwned(id));
    if (owned.length === 0) return;
    this.setSecondaryWeapon(owned[(owned.indexOf(this.secondaryWeaponId) + 1) % owned.length]);
    eventBus.emit(Events.FLOATING_TEXT, CONFIG.WEAPONS[this.secondaryWeaponId].name, '#00ffff');
  }

  reset() {
    this.heat = 0;
    this.isOverheated = false;
    this.overheatTimer = 0;
    this.primaryCooldown = 0;
    this.secondaryCooldown = 0;
    this.secondaryAmmo = this.maxSecondaryAmmo;
    this.ammoReload = 0;
    this.lockedTarget = null;
    this.lockProgress = 0;

    this.lanceMesh.visible = false;
    this.lanceActiveTimer = 0;

    for (let i = 0; i < this.primaryPool.length; i++) {
      this.primaryPool[i].active = false;
      this.primaryPool[i].mesh.visible = false;
    }
    for (let i = 0; i < this.missilePool.length; i++) {
      this.missilePool[i].active = false;
      this.missilePool[i].mesh.visible = false;
    }
    for (let i = 0; i < this.minePool.length; i++) {
      this.minePool[i].active = false;
      this.minePool[i].mesh.visible = false;
    }

    eventBus.emit(Events.WEAPON_HEAT_UPDATE, 0, false);
    eventBus.emit(Events.SECONDARY_AMMO_UPDATE, this.secondaryAmmo, this.maxSecondaryAmmo);
  }

  /**
   * Primary Fire Trigger (X / Left Click)
   * @param {object} playerVessel
   */
  firePrimary(playerVessel) {
    if (this.isOverheated || this.primaryCooldown > 0) return false;

    const spec = CONFIG.WEAPONS[this.primaryWeaponId] || CONFIG.WEAPONS[WeaponId.PLASMA_CANNONS];
    this.primaryCooldown = spec.cooldown || 0.14;

    // Apply weapon heat
    this.heat = Math.min(100, this.heat + (spec.heatPerShot || 10));
    if (this.heat >= 100) {
      this.isOverheated = true;
      this.overheatTimer = 2.2; // 2.2s overheat lockdown
      eventBus.emit(Events.FLOATING_TEXT, 'WEAPON OVERHEAT LOCKDOWN!', '#ff0044');
      eventBus.emit(Events.SHAKE_CAMERA, 0.4);
    }
    eventBus.emit(Events.WEAPON_HEAT_UPDATE, this.heat, this.isOverheated);

    const s = playerVessel.physics.s + 2.5;
    const d = playerVessel.physics.d;
    const h = playerVessel.physics.h + 0.35;
    const cannonsLevel = playerVessel.cannonsLevel || 1;

    // Multi-spread based on Tech Lab upgrade (Single -> Twin -> Triple spread)
    if (cannonsLevel === 1) {
      this._spawnPrimaryBolt(this.primaryWeaponId, s, d, h, 0, spec);
    } else if (cannonsLevel === 2) {
      this._spawnPrimaryBolt(this.primaryWeaponId, s, d - 0.65, h, 0, spec);
      this._spawnPrimaryBolt(this.primaryWeaponId, s, d + 0.65, h, 0, spec);
    } else {
      this._spawnPrimaryBolt(this.primaryWeaponId, s, d, h, 0, spec);
      this._spawnPrimaryBolt(this.primaryWeaponId, s, d - 0.85, h, -1.2, spec);
      this._spawnPrimaryBolt(this.primaryWeaponId, s, d + 0.85, h, 1.2, spec);
    }

    eventBus.emit(Events.PLAYER_FIRE, this.primaryWeaponId);
    return true;
  }

  _spawnPrimaryBolt(type, s, d, h, latVel, spec) {
    for (let i = 0; i < this.primaryPool.length; i++) {
      const b = this.primaryPool[i];
      if (!b.active) {
        b.active = true;
        b.type = type;
        b.s = s;
        b.d = d;
        b.h = h;
        b.prevS = s;
        b.prevD = d;
        b.prevH = h;
        b.speed = spec.projectileSpeed || 200;
        b.damage = spec.damage || 1.0;
        b.piercing = !!spec.piercing;
        b.chainRadius = spec.chainRadius || 0;
        b.latVel = latVel || 0;
        b.life = spec.range ? spec.range / b.speed : 1.8;
        trackSpline.trackToWorldSpace(s, d, h, b.mesh.position); // the hit-test sweeps from here

        if (type === WeaponId.HYPER_RAILGUN) {
          b.mesh.material = this.railgunMat;
          b.mesh.scale.set(1.4, 1.4, 2.5);
        } else if (type === WeaponId.ARC_LIGHTNING) {
          b.mesh.material = this.arcMat;
          b.mesh.scale.set(1.2, 1.2, 1.2);
        } else {
          b.mesh.material = this.plasmaMat;
          b.mesh.scale.set(1.0, 1.0, 1.0);
        }

        b.mesh.visible = true;
        break;
      }
    }
  }

  /**
   * Secondary Ordnance Fire Trigger (Q / Middle Click / Right Click)
   * @param {object} playerVessel
   */
  fireSecondary(playerVessel) {
    if (this.secondaryCooldown > 0 || this.secondaryAmmo <= 0) return false;

    const spec = CONFIG.WEAPONS[this.secondaryWeaponId] || CONFIG.WEAPONS[WeaponId.SWARM_MISSILES];
    const ammoCost = spec.ammoCost || 1;
    if (this.secondaryAmmo < ammoCost) return false;

    this.secondaryAmmo -= ammoCost;
    this.secondaryCooldown = spec.cooldown || 1.2;
    eventBus.emit(Events.SECONDARY_AMMO_UPDATE, this.secondaryAmmo, this.maxSecondaryAmmo);

    const s = playerVessel.physics.s;
    const d = playerVessel.physics.d;
    const h = playerVessel.physics.h;

    if (this.secondaryWeaponId === WeaponId.SWARM_MISSILES) {
      // Launch 2 Salvo Homing Micro-Missiles
      const targetD = this.lockedTarget ? laneOf(this.lockedTarget) : d;
      // A missile keeps what the car is faster than cruising: a boosting car would nearly keep up with it.
      const push = Math.max(0, (playerVessel.forwardVelocity || 0) - CONFIG.PHYSICS.BASE_SPEED);
      this._spawnMissile(s + 2.0, d - 0.8, h + 0.6, targetD, spec, push);
      this._spawnMissile(s + 2.0, d + 0.8, h + 0.6, targetD, spec, push);
      eventBus.emit(Events.FLOATING_TEXT, 'SWARM MISSILES AWAY!', '#ffaa00');
    } else if (this.secondaryWeaponId === WeaponId.PULSE_MINES) {
      // Deploy Kinetic Pulse Mine directly behind vehicle
      const deck = playerVessel.physics.onSkyway ? trackSpline.evaluateFrame(s - 3.2, _trackFrame).splitUpperY : 0;
      this._spawnMine(s - 3.2, d, deck + 0.15, spec);
      eventBus.emit(Events.MINE_DROPPED, s - 3.2, d);
      eventBus.emit(Events.FLOATING_TEXT, 'PULSE MINE ARMED!', '#ff0044');
    } else if (this.secondaryWeaponId === WeaponId.PHASE_LANCE) {
      // Fire Continuous Antimatter Lane Beam
      this.lanceActiveTimer = 0.55;
      this.lanceHitBoss = false;
      this.lanceMesh.position.set(playerVessel.position.x, playerVessel.position.y + 0.35, playerVessel.position.z);
      this.lanceMesh.quaternion.copy(playerVessel.meshGroup.quaternion);
      this.lanceMesh.visible = true;
      eventBus.emit(Events.SHAKE_CAMERA, 0.65);
      eventBus.emit(Events.FLOATING_TEXT, 'QUANTUM PHASE LANCE!', '#00ff88');
    }

    eventBus.emit(Events.PLAYER_SECONDARY_FIRE, this.secondaryWeaponId);
    return true;
  }

  _spawnMissile(s, d, h, targetD, spec, push = 0) {
    for (let i = 0; i < this.missilePool.length; i++) {
      const m = this.missilePool[i];
      if (!m.active) {
        m.active = true;
        m.s = s;
        m.d = d;
        m.h = h;
        m.prevS = s;
        m.prevD = d;
        m.prevH = h;
        m.targetD = targetD;
        m.speed = (spec.projectileSpeed || 155) + push;
        m.damage = spec.damage || 3.5;
        m.homingRate = spec.homingTurnRate || 4.8;
        m.life = 2.4;
        trackSpline.trackToWorldSpace(s, d, h, m.mesh.position);
        m.mesh.visible = true;
        break;
      }
    }
  }

  _spawnMine(s, d, h, spec) {
    for (let i = 0; i < this.minePool.length; i++) {
      const m = this.minePool[i];
      if (!m.active) {
        m.active = true;
        m.s = s;
        m.d = d;
        m.h = h;
        m.damage = spec.damage || 4.0;
        m.blastRadius = spec.blastRadius || 6.5;
        m.armTimer = 0.4;
        m.life = 25.0;

        trackSpline.trackToWorldSpace(s, d, h, _vPos);
        m.mesh.position.copy(_vPos);
        m.mesh.visible = true;
        break;
      }
    }
  }

  rechargeAmmo(amount = 1) {
    this.secondaryAmmo = Math.min(this.maxSecondaryAmmo, this.secondaryAmmo + amount);
    eventBus.emit(Events.SECONDARY_AMMO_UPDATE, this.secondaryAmmo, this.maxSecondaryAmmo);
  }

  /**
   * Fixed-Step Simulation Update (60 Hz)
   * @param {number} dt Timestep
   * @param {object} playerVessel
   * @param {Array<object>} targets Candidate lock targets (obstacles, rivals, boss)
   */
  update(dt, playerVessel, targets = []) {
    // 1. Cool Weapon Heat & Manage Overheat
    if (this.isOverheated) {
      this.overheatTimer -= dt;
      if (this.overheatTimer <= 0) {
        this.isOverheated = false;
        this.heat = 0;
        eventBus.emit(Events.FLOATING_TEXT, 'WEAPONS ONLINE', '#00ffcc');
      }
    } else if (this.heat > 0) {
      const coolingRate = 28.0; // 28% heat drop per second
      this.heat = Math.max(0, this.heat - coolingRate * dt);
    }
    eventBus.emit(Events.WEAPON_HEAT_UPDATE, this.heat, this.isOverheated);

    // Cooldown timers
    if (this.primaryCooldown > 0) this.primaryCooldown -= dt;
    if (this.secondaryCooldown > 0) this.secondaryCooldown -= dt;
    if (this.secondaryAmmo >= this.maxSecondaryAmmo) this.ammoReload = 0;
    else if ((this.ammoReload += dt) >= AMMO_RELOAD_S) {
      this.ammoReload = 0;
      this.rechargeAmmo(1);
    }

    // 2. Phase Lance Beam Active Duration
    if (this.lanceActiveTimer > 0) {
      this.lanceActiveTimer -= dt;
      this.lanceMesh.position.set(playerVessel.position.x, playerVessel.position.y + 0.35, playerVessel.position.z);
      this.lanceMesh.quaternion.copy(playerVessel.meshGroup.quaternion);
      if (this.lanceActiveTimer <= 0) {
        this.lanceMesh.visible = false;
      }
    }

    // 3. Update Target Lock-On System (Forward search along spline)
    this._updateLockOn(playerVessel, targets, dt);

    // 4. Update Primary Projectiles
    this._updatePrimaryBolts(dt);

    // 5. Update Swarm Missiles
    this._updateMissiles(dt);

    // 6. Update Pulse Mines
    this._updateMines(dt);
  }

  _updateLockOn(playerVessel, targets, dt) {
    const playerS = playerVessel.physics.s;
    const playerD = playerVessel.physics.d;
    let closestTarget = null;
    let closestDist = Infinity;

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (!t || !t.active) continue;

      const ds = (t.s !== undefined ? t.s : -t.z) - playerS;
      if (ds > 5.0 && ds < this.lockRange) {
        const dd = Math.abs(laneOf(t) - playerD);
        if (dd < 5.5 && ds < closestDist) {
          closestDist = ds;
          closestTarget = t;
        }
      }
    }

    if (closestTarget) {
      this.lockedTarget = closestTarget;
      this.lockProgress = Math.min(100, this.lockProgress + dt * 140);
      if (this.lockProgress >= 100) {
        eventBus.emit(Events.TARGET_LOCK_UPDATE, true, closestDist);
      }
    } else {
      this.lockedTarget = null;
      this.lockProgress = Math.max(0, this.lockProgress - dt * 200);
      if (this.lockProgress === 0) {
        eventBus.emit(Events.TARGET_LOCK_UPDATE, false, 0);
      }
    }
  }

  _updatePrimaryBolts(dt) {
    for (let i = 0; i < this.primaryPool.length; i++) {
      const b = this.primaryPool[i];
      if (!b.active) continue;

      b.prevS = b.s;
      b.prevD = b.d;
      b.prevH = b.h;
      b.prevZ = b.mesh.position.z;

      b.s += b.speed * dt;
      b.d += (b.latVel || 0) * dt;
      b.life -= dt;

      if (b.life <= 0) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }

      trackSpline.trackToWorldSpace(b.s, b.d, b.h, _vPos);
      b.mesh.position.copy(_vPos);

      // Orient forward along tangent
      trackSpline.evaluateFrame(b.s, _trackFrame);
      _vDir.copy(_trackFrame.tangent);
      b.mesh.quaternion.setFromUnitVectors(_V_FORWARD, _vDir);
    }
  }

  _updateMissiles(dt) {
    for (let i = 0; i < this.missilePool.length; i++) {
      const m = this.missilePool[i];
      if (!m.active) continue;

      m.prevS = m.s;
      m.prevD = m.d;
      m.prevH = m.h;
      m.prevZ = m.mesh.position.z;

      // Homing curvature towards target lane
      const errD = m.targetD - m.d;
      m.d += Math.sign(errD) * Math.min(Math.abs(errD), m.homingRate * dt * 4.0);
      m.s += m.speed * dt;
      m.life -= dt;

      if (m.life <= 0) {
        m.active = false;
        m.mesh.visible = false;
        continue;
      }

      trackSpline.trackToWorldSpace(m.s, m.d, m.h, _vPos);
      m.mesh.position.copy(_vPos);

      trackSpline.evaluateFrame(m.s, _trackFrame);
      _vDir.copy(_trackFrame.tangent);
      m.mesh.quaternion.setFromUnitVectors(_V_FORWARD, _vDir);
    }
  }

  _updateMines(dt) {
    for (let i = 0; i < this.minePool.length; i++) {
      const m = this.minePool[i];
      if (!m.active) continue;

      if (m.armTimer > 0) m.armTimer -= dt;
      m.life -= dt;

      if (m.life <= 0) {
        m.active = false;
        m.mesh.visible = false;
      }
    }
  }
}

export const weaponSystem = new WeaponSystem();
