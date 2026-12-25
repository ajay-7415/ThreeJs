/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Hero Vessel Controller & Hypercar Integrator
 * GEMINI.md §1.1, §1.2, §3.2 & §4.1 Standard:
 * - Integrates:
 *   1. Procedural 3D Hypercar Geometries from vehicleCatalog (Apex, Viper, Titan, Valkyrie, Kitsune, Spectre, Juggernaut, Seraphim)
 *   2. Procedural 3D Cockpit with animated steering yoke & holographic HUD from cockpitBuilder
 *   3. Full 6-DOF Spline Vehicle Physics & Stunt Engine from vehiclePhysics
 *   4. Custom GLSL HexShieldShader with impact ripples & parry flash
 *   5. Time Trial Ghost Car replay pacemaker & live split delta telemetry
 *   6. Kinetic Shield Parry window & EMP Nova Tactical Shockwave
 * - Zero hot-path allocations during gameplay updates & render interpolation
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { saveSystem } from '../core/save.js';
import {
  createHypercarMesh,
  disposeHypercar,
  computeEffectiveShipStats
} from './vehicles/vehicleCatalog.js';
import { CockpitInterior } from './vehicles/cockpitBuilder.js';
import { travelUniform } from './vehicles/carSurface.js';
import { VehiclePhysics } from '../systems/vehiclePhysics.js';
import {
  createHexShieldMaterial,
  shaderRegistry
} from '../graphics/shaders/shaderLibrary.js';
import { ghostRecorder } from '../core/ghostRecorder.js';
import { trackFeatureSystem } from '../track/trackFeatures.js';
import { stepBoost, addBoost } from '../systems/boostModel.js';
import { trackSpline } from '../math/spline3d.js';
import { telemetryMonitor } from '../core/telemetryMonitor.js';

/** Share of the car's height lost per unit of suspension compression (at most 0.45 on landing). */
const SQUASH = 0.6;
/** Brake lights against normal tail lights. */
const BRAKE_GLOW = 2.1;
/** City lights sliding over the paint: lights per metre driven, about one a second. */
const LIGHT_TRAVEL = 0.013;
/** Pulse of a car that cannot be hit (rad/s): two a second, slow enough for photosensitive players. */
const PULSE_RATE = 12.5;
/** Height of the car's origin above the road (m). */
const RIDE_HEIGHT = 0.45;

// Pre-allocated scratch vectors and quaternions (§1.2)
const _vInterpPos = new THREE.Vector3();
const _qInterpRot = new THREE.Quaternion();
const _vEuler = new THREE.Euler(0, 0, 0, 'YXZ');

export class PlayerVessel {
  constructor() {
    /** How far the car is drawn below the road (m). */
    this.renderFallDepth = 0;
    this.root = new THREE.Group();
    this.meshGroup = new THREE.Group();
    this.root.add(this.meshGroup);

    // Hypercar Model & Customizer Assemblies
    this.shipIndex = 0;
    this.config = CONFIG.SHIPS[0];
    this.currentHypercar = null;
    this.engineColor = new THREE.Color(0x00ffff);

    // 6-DOF Spline Vehicle Physics Engine
    this.physics = new VehiclePhysics();

    // Procedural 3D Cockpit
    this.cockpit = new CockpitInterior();
    this.meshGroup.add(this.cockpit.root);

    // Backward-compatible Transform & Velocity Properties
    this.position = new THREE.Vector3(0, 0.45, 0);
    this.prevPosition = new THREE.Vector3(0, 0.45, 0);
    this.renderPosition = new THREE.Vector3(0, 0.45, 0);
    this.renderS = 0;
    this.lateralVelocity = 0;
    this.forwardVelocity = CONFIG.PHYSICS.BASE_SPEED;
    this.verticalVelocity = 0;
    this.roll = 0;
    this.prevRoll = 0;
    this.pitch = 0;
    this.prevPitch = 0;
    this.yaw = 0;
    this.prevYaw = 0;
    this.steerAngle = 0;
    this.wheelSpin = 0;
    this.hitboxRadius = 1.35;

    // Combat & Shield State
    this.maxShield = 100;
    this.shield = 100;
    /** Self-repair after a while without a hit; null in modes without it. @type {{ afterSeconds: number, perSecond: number }|null} */
    this.shieldRepair = null;
    this.secondsSinceHit = 0;
    this.boostEnergy = 100;
    this.boostDepleted = false;
    this.empCharge = 100;
    this.empWaveTimer = 0;
    this.isBoosting = false;
    this.isBraking = false;
    this.isInvulnerable = false;
    this.invulnerableTimer = 0;
    this.isParrying = false;
    this.parryTimer = 0;
    this.isAirborne = false;

    // Upgrades & Tech Lab
    this.cannonsLevel = 1;
    this.shieldsLevel = 1;
    this.magnetLevel = 0;
    this.magnetRadius = 0;
    this.overdriveLevel = 1;
    this.applyUpgrades();

    // Hexagonal Energy Shield Dome
    this.shieldMat = createHexShieldMaterial(0x00f0ff, 0xff007f);
    shaderRegistry.register(this.shieldMat);

    const shieldGeo = new THREE.SphereGeometry(2.2, 28, 18);
    shieldGeo.scale(0.72, 0.5, 1.28);
    this.shieldDome = new THREE.Mesh(shieldGeo, this.shieldMat);
    /** True while the car is shown in the hangar. */
    this.showroom = false;
    this.seenFromInside = false;
    this.shieldDome.position.set(0, 0.1, 0);
    this.meshGroup.add(this.shieldDome);

    // EMP Nova Shockwave Ring
    const empRingGeo = new THREE.RingGeometry(1.6, 2.6, 36);
    empRingGeo.rotateX(-Math.PI / 2);
    this.empRingMat = new THREE.MeshBasicMaterial({
      color: 0x00ffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.empRingMesh = new THREE.Mesh(empRingGeo, this.empRingMat);
    this.empRingMesh.visible = false;
    this.root.add(this.empRingMesh);

    this._loadGarageSpec();
  }

  _loadGarageSpec() {
    const loadout = saveSystem.getLoadout() || {
      shipIndex: 0,
      wingId: 'stock_gt',
      rimId: 'cyber_spoke',
      liveryId: 'factory',
      neonColor: '#00ffff'
    };

    this.shipIndex = loadout.shipIndex || 0;
    this.config = CONFIG.SHIPS[this.shipIndex];
    this.hitboxRadius = this.config.hitboxRadius || 1.35;

    // Remove existing hypercar if any
    if (this.currentHypercar) {
      this.meshGroup.remove(this.currentHypercar.group);
      disposeHypercar(this.currentHypercar);
      this.currentHypercar = null;
    }

    // Build customized hypercar
    this.currentHypercar = createHypercarMesh(this.shipIndex, {
      wingId: loadout.wingId,
      rimId: loadout.rimId,
      liveryId: loadout.liveryId,
      neonHex: loadout.neonColor
    });
    this.meshGroup.add(this.currentHypercar.group);
    for (const flame of this.currentHypercar.thrusterFlames) flame.visible = !this.showroom;

    // Set engine / shield color
    this.engineColor.setStyle(loadout.neonColor || '#00ffff');
    this.shieldMat.uniforms.uColor.value.copy(this.engineColor);
  }

  setShip(index) {
    if (index < 0 || index >= CONFIG.SHIPS.length) return;
    this.shipIndex = index;
    this.config = CONFIG.SHIPS[index];
    this.hitboxRadius = this.config.hitboxRadius;

    const loadout = saveSystem.getLoadout() || {};
    loadout.shipIndex = index;
    saveSystem.setLoadout(loadout);

    this._loadGarageSpec();
  }

  setCustomization(partialLoadout) {
    const current = saveSystem.getLoadout() || {
      shipIndex: this.shipIndex,
      wingId: 'stock_gt',
      rimId: 'cyber_spoke',
      liveryId: 'factory',
      neonColor: '#00ffff'
    };
    const updated = Object.assign({}, current, partialLoadout);
    saveSystem.setLoadout(updated);
    this._loadGarageSpec();
  }

  setEngineColor(hexStr) {
    this.engineColor.setStyle(hexStr);
    this.shieldMat.uniforms.uColor.value.copy(this.engineColor);

    const loadout = saveSystem.getLoadout() || {};
    loadout.neonColor = hexStr;
    saveSystem.setLoadout(loadout);

    // Same parts createHypercarMesh paints in this colour, so a rebuild looks no different.
    const { neonMat, underglowMat, flameMat } = this.currentHypercar.materials;
    neonMat.color.copy(this.engineColor);
    underglowMat.color.copy(this.engineColor);
    flameMat.uniforms.uOuterColor.value.copy(this.engineColor);
  }

  applyUpgrades() {
    this.cannonsLevel = saveSystem.getUpgradeLevel('cannons');
    this.shieldsLevel = saveSystem.getUpgradeLevel('shields');
    this.magnetLevel = saveSystem.getUpgradeLevel('magnet');
    this.overdriveLevel = saveSystem.getUpgradeLevel('overdrive');

    const shieldCaps = CONFIG.UPGRADES.shields.shieldCaps || [100, 115, 130, 150, 175];
    this.maxShield = shieldCaps[this.shieldsLevel - 1] || 100;
    const radii = CONFIG.UPGRADES.magnet.radii || [0, 12, 18, 26, 36];
    this.magnetRadius = radii[this.magnetLevel] || 0;
  }

  setCockpitVisible(visible) {
    if (this.cockpit) {
      this.cockpit.setVisible(visible);
    }
    // from inside, the body and the shield would only block the view
    this.seenFromInside = visible;
    if (this.currentHypercar) this.currentHypercar.group.visible = !visible;
  }

  /**
   * Hangar display: hide gameplay-only effects around the car.
   * @param {boolean} active
   */
  setShowroom(active) {
    this.showroom = active;
    if (active) this.setCockpitVisible(false);
    if (active) this.root.position.set(0, 0.45, 0);
    if (this.currentHypercar) {
      for (const flame of this.currentHypercar.thrusterFlames) flame.visible = !active;
      if (active) {
        for (const wheel of this.currentHypercar.wheels) wheel.rotation.x = 0;
        for (const pivot of this.currentHypercar.frontPivots) pivot.rotation.y = 0;
      }
    }
    this.shieldDome.visible = !active && this.shield > 0;
  }

  reset(startS = 0, startD = 0) {
    this.applyUpgrades();
    this.physics.reset(startS, startD);

    // Pose the car on the track start (custom loops don't start at the origin facing -Z),
    // so the countdown shows it on the grid instead of floating at 0,0,0.
    this.physics.getInterpolatedTransform(1.0, this.position, _qInterpRot);
    this.position.y += 0.45;
    this.prevPosition.copy(this.position);
    this.renderPosition.copy(this.position);
    this.renderS = startS;
    this.root.position.copy(this.position);
    this.root.visible = true;

    this.meshGroup.position.set(0, 0, 0);
    this.meshGroup.quaternion.copy(_qInterpRot);

    this.lateralVelocity = 0;
    this.forwardVelocity = CONFIG.PHYSICS.BASE_SPEED;
    this.verticalVelocity = 0;

    this.roll = 0;
    this.prevRoll = 0;
    this.pitch = 0;
    this.prevPitch = 0;
    this.yaw = 0;
    this.prevYaw = 0;
    this.steerAngle = 0;
    this.wheelSpin = 0;

    this.shield = this.maxShield;
    this.secondsSinceHit = 0;
    this.boostEnergy = 100;
    this.boostDepleted = false;
    this.empCharge = 100;
    this.empWaveTimer = 0;
    if (this.empRingMesh) this.empRingMesh.visible = false;

    this.isBoosting = false;
    this.isBraking = false;
    this.isInvulnerable = false;
    this.invulnerableTimer = 0;
    this.isParrying = false;
    this.parryTimer = 0;
    this.isAirborne = false;
    trackFeatureSystem.reset();

    eventBus.emit(Events.SHIELD_UPDATE, 100);
    eventBus.emit(Events.BOOST_UPDATE, false);
    eventBus.emit(Events.EMP_UPDATE, 100);
  }

  savePrevState() {
    this.physics.savePrevState();
    this.prevPosition.copy(this.position);
    this.prevRoll = this.roll;
    this.prevPitch = this.pitch;
    this.prevYaw = this.yaw;
  }

  /**
   * Fixed-Step Simulation Update (60 Hz)
   */
  update(dt, inputSteer, inputBoost, inputBrake, inputsExtra = {}) {
    // 1. Invulnerability & Parry Timers
    if (this.invulnerableTimer > 0) {
      this.invulnerableTimer -= dt;
      if (this.invulnerableTimer <= 0) this.isInvulnerable = false;
    }

    if (this.parryTimer > 0) {
      this.parryTimer -= dt;
      if (this.parryTimer <= 0) {
        this.isParrying = false;
      }
    }

    // 2. Boost Energy & Overdrive Cooling
    // Shared with the headless replay simulation (systems/boostModel.js)
    stepBoost(this, inputBoost, inputBrake, dt, this.overdriveLevel);
    eventBus.emit(Events.BOOST_UPDATE, this.isBoosting);

    // Passive EMP Capacitor trickle
    if (this.empCharge < 100) {
      this.empCharge = Math.min(100, this.empCharge + dt * 3.2);
      eventBus.emit(Events.EMP_UPDATE, this.empCharge);
    }

    this.secondsSinceHit += dt;
    if (this.shieldRepair && this.shield < this.maxShield && this.secondsSinceHit > this.shieldRepair.afterSeconds) {
      this.rechargeShield(this.shieldRepair.perSecond * dt);
    }

    // Seraphim Omega Passive Shield Regen
    if (this.config.key === 'seraphim_omega' && this.shield < this.maxShield) {
      this.shield = Math.min(this.maxShield, this.shield + 2.5 * dt);
      eventBus.emit(Events.SHIELD_UPDATE, (this.shield / this.maxShield) * 100);
    }

    // 3. Drive 6-DOF Spline Vehicle Physics
    const physicsInputs = {
      steer: inputSteer,
      boost: this.isBoosting,
      brake: this.isBraking,
      pitchUp: !!inputsExtra.pitchUp,
      pitchDown: !!inputsExtra.pitchDown,
      jump: !!inputsExtra.jump,
      dodge: !!inputsExtra.dodge
    };

    const effectiveStats = computeEffectiveShipStats(
      this.shipIndex,
      saveSystem.getLoadout()?.wingId || 'stock_gt',
      { shields: this.shieldsLevel }
    );

    this.physics.update(dt, physicsInputs, effectiveStats);

    // Boost earned by the physics this step (drift turbo release, stunt landing)
    if (this.physics.pendingBoostAward > 0) {
      addBoost(this, this.physics.pendingBoostAward);
      this.physics.pendingBoostAward = 0;
    }

    // Sync Properties back from Physics
    this.forwardVelocity = this.physics.forwardVelocity;
    this.lateralVelocity = this.physics.lateralVelocity;
    this.verticalVelocity = this.physics.verticalVelocity;
    this.isAirborne = this.physics.isAirborne;
    this.steerAngle = -inputSteer * 0.38;

    // Tunnels, split skyways and pit-repair strips (ramps stay in VehiclePhysics)
    trackFeatureSystem.updatePlayerFeatures(
      dt,
      this.physics.prevS,
      this.physics.s,
      this.physics.d,
      this.physics.h,
      trackSpline,
      this
    );

    // Update World Position from Physics Track-Space (s, d, h)
    this.physics.getInterpolatedTransform(1.0, this.position, _qInterpRot);
    this.position.y += 0.45; // Chassis hover offset above road deck

    _vEuler.setFromQuaternion(_qInterpRot, 'YXZ');
    this.roll = _vEuler.z;
    this.pitch = _vEuler.x;
    this.yaw = _vEuler.y;

    // 4. Ghost Telemetry Recording
    ghostRecorder.recordFrame(
      dt,
      this.physics.s,
      this.physics.d,
      this.physics.h,
      this.roll,
      this.pitch,
      this.yaw,
      this.forwardVelocity
    );

    // 5. Run Metrics Telemetry Logging
    const speedKmh = this.forwardVelocity * 3.6;
    telemetryMonitor.recordFrameMetrics(
      dt,
      speedKmh,
      (this.shield / this.maxShield) * 100,
      this.boostEnergy,
      1.0,
      16.6
    );
  }

  /**
   * Render Interpolation (60-144+ FPS)
   */
  interpolate(alpha, rawDt) {
    if (this.showroom) return; // the last step of a race may come after the car was put on display
    const p = this.physics;
    this.renderFallDepth = Math.max(0, -(p.prevH + p.prevRampHeight + (p.h + p.rampHeight - p.prevH - p.prevRampHeight) * alpha));
    this.renderS = this.physics.prevS + (this.physics.s - this.physics.prevS) * alpha;
    this.physics.getInterpolatedTransform(alpha, this.renderPosition, _qInterpRot);
    this.renderPosition.y += 0.45;
    this.root.position.copy(this.renderPosition);
    this.meshGroup.quaternion.copy(_qInterpRot);
    // Landing: the body sinks towards the wheels, which stay on the road.
    const squash = this.physics.suspensionCompression[0] * SQUASH;
    this.meshGroup.scale.y = 1 - squash;
    this.meshGroup.position.y = -RIDE_HEIGHT * squash;

    // Spin hypercar wheels & steer front pivots
    this.wheelSpin -= this.forwardVelocity * rawDt * 1.5;
    if (this.currentHypercar) {
      for (let i = 0; i < this.currentHypercar.wheels.length; i++) {
        this.currentHypercar.wheels[i].rotation.x = this.wheelSpin;
      }
      for (let i = 0; i < this.currentHypercar.frontPivots.length; i++) {
        this.currentHypercar.frontPivots[i].rotation.y = this.steerAngle;
      }

      // Active DRS flap deployment
      for (let i = 0; i < this.currentHypercar.drsFlaps.length; i++) {
        const flap = this.currentHypercar.drsFlaps[i];
        const targetRot = this.isBoosting ? 0.38 : (this.isBraking ? -0.45 : 0.0);
        flap.rotation.x += (targetRot - flap.rotation.x) * (1 - Math.exp(-14.0 * rawDt));
      }

      // Throttle exhaust flame cones
      for (let i = 0; i < this.currentHypercar.thrusterFlames.length; i++) {
        const flame = this.currentHypercar.thrusterFlames[i];
        const boostScale = this.isBoosting ? 1.9 : Math.min(1.0, this.forwardVelocity / 90.0);
        flame.scale.set(1.0, 1.0, Math.max(0.2, boostScale));
      }
      this._updateCarLights(rawDt);
    }

    // Update Cockpit Interior (HUD, shift lights, yoke)
    if (this.cockpit && this.cockpit.root.visible) {
      const speedRatio = Math.min(1.0, this.forwardVelocity / CONFIG.PHYSICS.MAX_SPEED);
      this.cockpit.update(
        rawDt,
        this.steerAngle,
        speedRatio,
        (this.shield / this.maxShield) * 100,
        this.boostEnergy,
        this.empCharge,
        this.isBoosting
      );
    }

    // Update Hexagonal Shield Shader
    this.shieldMat.uniforms.uTime.value += rawDt;
    this.shieldMat.uniforms.uImpact.value *= Math.exp(-6.0 * rawDt);
    this.shieldMat.uniforms.uShieldIntegrity.value = Math.max(0, this.shield / this.maxShield);
    this.shieldMat.uniforms.uParryActive.value = this.isParrying ? 1.0 : 0.0;
    if (this.physics.respawnProtection > 0) this.triggerShieldImpact(0.45 + 0.2 * Math.sin(this.physics.respawnProtection * 20)); // shown as a pulsing shield
    this.shieldDome.visible = this.shield > 0 && !this.showroom && !this.seenFromInside;

    // Update EMP Shockwave Ring Expansion
    if (this.empWaveTimer > 0) {
      this.empWaveTimer -= rawDt;
      const progress = 1.0 - Math.max(0, this.empWaveTimer / 0.55);
      const scale = 1.0 + progress * 28.0;
      this.empRingMesh.scale.set(scale, scale, 1);
      this.empRingMat.opacity = (1.0 - progress) * 0.92;
      if (this.empWaveTimer <= 0) {
        this.empRingMesh.visible = false;
      }
    }

  }

  /** Brake lights, the light on the road, and a slow pulse while nothing can hit the car. */
  _updateCarLights(rawDt) {
    const { surfaceMat, underglowMat } = this.currentHypercar.materials;
    const brake = surfaceMat.uniforms.uBrake;
    brake.value += ((this.isBraking ? BRAKE_GLOW : 1) - brake.value) * (1 - Math.exp(-18 * rawDt));
    underglowMat.uniforms.uBrake.value = brake.value;
    const height = Math.max(0, this.physics.h + this.physics.rampHeight);
    underglowMat.uniforms.uStrength.value = 1 / (1 + 2.5 * height); // it belongs on the road, not in the air
    travelUniform.value = (travelUniform.value + this.forwardVelocity * rawDt * LIGHT_TRAVEL) % 1;

    const protectedFor = Math.max(0, this.invulnerableTimer);
    const pulse = protectedFor > 0 ? 0.5 + 0.5 * Math.sin(protectedFor * PULSE_RATE) : 0;
    surfaceMat.uniforms.uFlash.value = 0.3 * pulse;
    if (protectedFor > 0) this.triggerShieldImpact(0.18 + 0.2 * pulse);
  }

  updateHangar(dt) {
    this.meshGroup.position.y = 0;
    this.meshGroup.scale.y = 1;
    this.meshGroup.rotation.set(0, 0, 0);
    this.shieldMat.uniforms.uTime.value += dt;
    this.shieldMat.uniforms.uImpact.value *= Math.exp(-6.0 * dt);
    this.shieldMat.uniforms.uShieldIntegrity.value = 0.50;
  }

  launchAirborne(launchVelY = 16.5, isMega = false) {
    this.physics.launchAirborne(launchVelY, isMega);
    this.isAirborne = true;
  }

  triggerParry() {
    this.isParrying = true;
    this.parryTimer = 0.35; // 350ms parry window
    this.triggerShieldImpact(1.2);
    eventBus.emit(Events.SHIELD_PARRY);
    eventBus.emit(Events.FLOATING_TEXT, 'PARRY READY!', '#00ff88');
  }

  triggerShieldImpact(intensity = 1.0) {
    if (this.shieldMat) {
      this.shieldMat.uniforms.uImpact.value = Math.max(this.shieldMat.uniforms.uImpact.value, intensity);
    }
  }

  takeDamage(amount) {
    // Check Shield Parry
    if (this.isParrying) {
      this.rechargeBoost(35);
      this.rechargeEmp(25);
      this.triggerShieldImpact(1.5);
      eventBus.emit(Events.FLOATING_TEXT, 'PERFECT PARRY! +35% BOOST', '#00ffcc');
      eventBus.emit(Events.SHAKE_CAMERA, 0.45);
      return false;
    }

    if (this.isInvulnerable || this.physics.isFalling || this.physics.respawnProtection > 0) return false;

    // Defense reduction
    const defReduction = Math.max(0, (this.config.shield - 70) * 0.003);
    const actualDamage = Math.max(10, amount * (1 - defReduction));

    this.shield = Math.max(0, this.shield - actualDamage);
    this.secondsSinceHit = 0;
    this.isInvulnerable = true;
    this.invulnerableTimer = this.config.key === 'spectre_phantom' ? 2.3 : 1.4;
    this.triggerShieldImpact(1.0);

    eventBus.emit(Events.SHIELD_HIT);
    eventBus.emit(Events.SHIELD_UPDATE, (this.shield / this.maxShield) * 100);
    eventBus.emit(Events.SHAKE_CAMERA, 0.75);

    if (this.shield <= 0) {
      eventBus.emit(Events.PLAYER_DEATH);
      return true;
    }
    return false;
  }

  rechargeShield(amount) {
    this.shield = Math.min(this.maxShield, this.shield + amount);
    eventBus.emit(Events.SHIELD_UPDATE, (this.shield / this.maxShield) * 100);
  }

  rechargeBoost(amount) {
    addBoost(this, amount);
  }

  rechargeEmp(amount) {
    this.empCharge = Math.min(100, this.empCharge + amount);
    eventBus.emit(Events.EMP_UPDATE, this.empCharge);
  }

  triggerEmp() {
    if (this.empCharge < 100) return false;
    this.empCharge = 0;
    this.empWaveTimer = 0.55;
    this.isInvulnerable = true;
    this.invulnerableTimer = Math.max(this.invulnerableTimer, 1.2);
    this.triggerShieldImpact(1.0);

    if (this.empRingMesh) {
      this.empRingMesh.scale.set(1, 1, 1);
      this.empRingMat.color.copy(this.engineColor);
      this.empRingMat.opacity = 0.95;
      this.empRingMesh.visible = true;
    }

    eventBus.emit(Events.EMP_UPDATE, 0);
    eventBus.emit(Events.SHAKE_CAMERA, 0.85);
    return true;
  }
}

export const playerVessel = new PlayerVessel();
