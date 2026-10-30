/**
 * CYBERDRIVE 2099 - Hero Vessel Controller & Procedural Ship Geometries
 * GEMINI.md §1.1, §1.2 & §3.2 Standard
 * - 100% procedural 3D ship construction (Apex, Viper, Titan)
 * - Zero hot-path vector allocations
 * - Animated wings, engine glow, and banking tilt
 * - Analytic sphere/capsule collision bounds
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { saveSystem } from '../core/save.js';
import { trackManager } from './track.js';

// Pre-allocated scratch vectors (§1.2)
const _vPos = new THREE.Vector3();

// Custom Hexagonal Energy Shield GLSL Shader (§3.2)
const HexShieldShader = {
  uniforms: {
    uTime: { value: 0 },
    uColor: { value: new THREE.Color(0x00f0ff) },
    uImpact: { value: 0.0 },
    uShieldIntegrity: { value: 1.0 }
  },
  vertexShader: `
    varying vec3 vNormal;
    varying vec3 vPosition;
    varying vec2 vUv;
    void main() {
      vNormal = normalize(normalMatrix * normal);
      vPosition = position;
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform float uTime;
    uniform vec3 uColor;
    uniform float uImpact;
    uniform float uShieldIntegrity;
    varying vec3 vNormal;
    varying vec3 vPosition;
    varying vec2 vUv;

    float hexDist(vec2 p) {
      p = abs(p);
      float c = dot(p, normalize(vec2(1.0, 1.73205)));
      c = max(c, p.x);
      return c;
    }

    vec4 hexCoords(vec2 uv) {
      vec2 r = vec2(1.0, 1.73205);
      vec2 h = r * 0.5;
      vec2 a = mod(uv, r) - h;
      vec2 b = mod(uv - h, r) - h;
      vec2 gv = dot(a, a) < dot(b, b) ? a : b;
      float x = atan(gv.x, gv.y);
      float y = 0.5 - hexDist(gv);
      return vec4(x, y, 0.0, 0.0);
    }

    void main() {
      vec3 viewDir = vec3(0.0, 0.0, 1.0);
      float fresnel = pow(1.0 - abs(dot(vNormal, viewDir)), 2.8);

      vec4 hc = hexCoords(vUv * 14.0);
      float hexEdge = smoothstep(0.04, 0.12, hc.y);
      float grid = 1.0 - hexEdge;

      float distFromCenter = length(vPosition.xy);
      float ripple = sin((distFromCenter - uTime * 6.5) * 12.0) * 0.5 + 0.5;
      ripple *= uImpact;

      float glow = (fresnel * 0.45 + grid * 0.4 + ripple * 0.95);
      float alpha = glow * uShieldIntegrity * (0.25 + uImpact * 0.75);

      vec3 col = mix(uColor, vec3(1.0, 1.0, 1.0), uImpact * 0.6);

      gl_FragColor = vec4(col, alpha);
    }
  `
};

class PlayerVessel {
  constructor() {
    this.root = new THREE.Group();
    this.meshGroup = new THREE.Group();
    this.root.add(this.meshGroup);

    this.shipIndex = 0;
    this.config = CONFIG.SHIPS[0];
    this.engineColor = new THREE.Color(0x00ffff);

    // Physics & Simulation State
    this.position = new THREE.Vector3(0, 0.9, 0);
    this.prevPosition = new THREE.Vector3(0, 0.9, 0);
    this.renderPosition = new THREE.Vector3(0, 0.9, 0);
    this.lateralVelocity = 0;
    this.forwardVelocity = CONFIG.PHYSICS.BASE_SPEED;
    this.roll = 0;
    this.prevRoll = 0;
    this.pitch = 0;
    this.prevPitch = 0;
    this.yaw = 0;
    this.prevYaw = 0;
    this.maxShield = 100;
    this.shield = 100;
    this.boostEnergy = 100;
    this.empCharge = 100; // 0-100% EMP Nova Tactical Capacitor (§4.3)
    this.empWaveTimer = 0;
    this.isBoosting = false;
    this.isBraking = false;
    this.isInvulnerable = false;
    this.invulnerableTimer = 0;
    this.hitboxRadius = 1.4;

    // Tech Lab Upgrades
    this.cannonsLevel = 1;
    this.shieldsLevel = 1;
    this.magnetLevel = 0;
    this.magnetRadius = 0;
    this.overdriveLevel = 1;
    this.applyUpgrades();

    // Glowing Engine Thruster Meshes
    this.thrusterGlows = [];
    this.shipMeshes = [];

    // Hexagonal Energy Shield Dome (§3.2)
    this.shieldMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(HexShieldShader.uniforms),
      vertexShader: HexShieldShader.vertexShader,
      fragmentShader: HexShieldShader.fragmentShader,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const shieldGeo = new THREE.SphereGeometry(2.35, 24, 18);
    this.shieldDome = new THREE.Mesh(shieldGeo, this.shieldMat);
    this.meshGroup.add(this.shieldDome);

    // EMP Nova Shockwave Ring (§3.2 & §3.3)
    const empRingGeo = new THREE.RingGeometry(1.6, 2.5, 36);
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

    this._buildVessels();
  }

  _buildVessels() {
    // Build procedural 3D representations for each ship class
    for (let i = 0; i < CONFIG.SHIPS.length; i++) {
      const shipDef = CONFIG.SHIPS[i];
      const shipModel = this._createShipGeometry(shipDef);
      shipModel.visible = (i === this.shipIndex);
      this.meshGroup.add(shipModel);
      this.shipMeshes.push(shipModel);
    }
  }

  _createShipGeometry(def) {
    const group = new THREE.Group();

    // High-tech PBR Material
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x111625,
      metalness: 0.85,
      roughness: 0.25,
    });

    const accentMat = new THREE.MeshStandardMaterial({
      color: def.primaryColor,
      metalness: 0.9,
      roughness: 0.2,
      emissive: def.accentColor,
      emissiveIntensity: 0.35,
    });

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x050d1a,
      metalness: 0.1,
      roughness: 0.05,
      transmission: 0.9,
      transparent: true,
      opacity: 0.85,
    });

    const engineMat = new THREE.MeshBasicMaterial({
      color: this.engineColor,
    });

    if (def.id === 0) {
      // APEX PHOENIX (Interceptor: Sharp needle nose, swept wings)
      // 1. Fuselage - pointed forward (-Z)
      const fuselageGeo = new THREE.ConeGeometry(0.7, 3.8, 6);
      fuselageGeo.rotateX(-Math.PI / 2);
      const fuselage = new THREE.Mesh(fuselageGeo, bodyMat);
      fuselage.scale.set(1, 0.45, 1);
      fuselage.position.set(0, 0, 0);
      group.add(fuselage);

      // 2. Cockpit Canopy
      const canopyGeo = new THREE.SphereGeometry(0.5, 12, 10);
      canopyGeo.scale(0.65, 0.4, 1.4);
      const canopy = new THREE.Mesh(canopyGeo, glassMat);
      canopy.position.set(0, 0.22, -0.2);
      group.add(canopy);

      // 3. Swept Delta Wings
      const wingShape = new THREE.Shape();
      wingShape.moveTo(0, 0);
      wingShape.lineTo(2.4, -1.2);
      wingShape.lineTo(2.0, -1.8);
      wingShape.lineTo(0, -1.0);
      wingShape.closePath();

      const extrudeSettings = { depth: 0.08, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02 };
      const wingGeo = new THREE.ExtrudeGeometry(wingShape, extrudeSettings);
      wingGeo.rotateX(Math.PI / 2);

      const leftWing = new THREE.Mesh(wingGeo, accentMat);
      leftWing.position.set(0.3, 0.05, 0.4);
      group.add(leftWing);

      const rightWing = new THREE.Mesh(wingGeo, accentMat);
      rightWing.scale.x = -1;
      rightWing.position.set(-0.3, 0.05, 0.4);
      group.add(rightWing);

      // 4. Dual Engine Thruster Cones
      const thrusterGeo = new THREE.CylinderGeometry(0.2, 0.28, 0.7, 12);
      thrusterGeo.rotateX(Math.PI / 2);
      const tLeft = new THREE.Mesh(thrusterGeo, bodyMat);
      tLeft.position.set(0.55, 0.05, 1.8);
      const tRight = new THREE.Mesh(thrusterGeo, bodyMat);
      tRight.position.set(-0.55, 0.05, 1.8);
      group.add(tLeft, tRight);

      // 5. Plasma Exhaust Glow Discs
      const glowGeo = new THREE.RingGeometry(0.04, 0.24, 16);
      const gLeft = new THREE.Mesh(glowGeo, engineMat);
      gLeft.position.set(0.55, 0.05, 2.16);
      const gRight = new THREE.Mesh(glowGeo, engineMat);
      gRight.position.set(-0.55, 0.05, 2.16);
      group.add(gLeft, gRight);
      this.thrusterGlows.push(gLeft, gRight);

    } else if (def.id === 1) {
      // VIPER GHOST (Forward-swept wings, twin stabilizers)
      const bodyGeo = new THREE.BoxGeometry(0.9, 0.4, 3.4);
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      group.add(body);

      const noseGeo = new THREE.ConeGeometry(0.65, 1.5, 4);
      noseGeo.rotateX(-Math.PI / 2);
      const nose = new THREE.Mesh(noseGeo, accentMat);
      nose.position.set(0, 0, -2.1);
      group.add(nose);

      // Forward-swept wings
      const viperWingShape = new THREE.Shape();
      viperWingShape.moveTo(0, 0);
      viperWingShape.lineTo(2.2, 0.8);
      viperWingShape.lineTo(2.0, 0.2);
      viperWingShape.lineTo(0, -0.8);
      viperWingShape.closePath();
      const viperWingGeo = new THREE.ExtrudeGeometry(viperWingShape, { depth: 0.08, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02 });
      viperWingGeo.rotateX(Math.PI / 2);
      const vLeft = new THREE.Mesh(viperWingGeo, accentMat);
      vLeft.position.set(0.4, 0.05, 0.1);
      const vRight = new THREE.Mesh(viperWingGeo, accentMat);
      vRight.scale.x = -1;
      vRight.position.set(-0.4, 0.05, 0.1);
      group.add(vLeft, vRight);

      // Twin angled vertical stabilizers
      const stabGeo = new THREE.BoxGeometry(0.08, 0.85, 1.2);
      const sLeft = new THREE.Mesh(stabGeo, accentMat);
      sLeft.rotation.z = -0.3;
      sLeft.position.set(0.7, 0.4, 0.8);
      const sRight = new THREE.Mesh(stabGeo, accentMat);
      sRight.rotation.z = 0.3;
      sRight.position.set(-0.7, 0.4, 0.8);
      group.add(sLeft, sRight);

      const glowGeo = new THREE.CircleGeometry(0.26, 16);
      const glow = new THREE.Mesh(glowGeo, engineMat);
      glow.position.set(0, 0, 1.72);
      group.add(glow);
      this.thrusterGlows.push(glow);

    } else {
      // TITAN HEAVY (Armored dreadnought, broad twin fuselages)
      const hullGeo = new THREE.BoxGeometry(2.4, 0.65, 3.6);
      const hull = new THREE.Mesh(hullGeo, bodyMat);
      group.add(hull);

      const armorPlatesGeo = new THREE.BoxGeometry(2.6, 0.25, 2.2);
      const armor = new THREE.Mesh(armorPlatesGeo, accentMat);
      armor.position.set(0, 0.25, -0.2);
      group.add(armor);

      const glowGeo = new THREE.RingGeometry(0.08, 0.35, 16);
      const g1 = new THREE.Mesh(glowGeo, engineMat);
      g1.position.set(0.8, 0, 1.82);
      const g2 = new THREE.Mesh(glowGeo, engineMat);
      g2.position.set(-0.8, 0, 1.82);
      group.add(g1, g2);
      this.thrusterGlows.push(g1, g2);
    }

    return group;
  }

  setShip(index) {
    if (index < 0 || index >= CONFIG.SHIPS.length) return;
    this.shipIndex = index;
    this.config = CONFIG.SHIPS[index];
    this.hitboxRadius = this.config.hitboxRadius;

    for (let i = 0; i < this.shipMeshes.length; i++) {
      this.shipMeshes[i].visible = (i === index);
    }
  }

  setEngineColor(hexStr) {
    this.engineColor.setStyle(hexStr);
    for (let i = 0; i < this.thrusterGlows.length; i++) {
      this.thrusterGlows[i].material.color.copy(this.engineColor);
    }
  }

  applyUpgrades() {
    this.cannonsLevel = saveSystem.getUpgradeLevel('cannons');
    this.shieldsLevel = saveSystem.getUpgradeLevel('shields');
    this.magnetLevel = saveSystem.getUpgradeLevel('magnet');
    this.overdriveLevel = saveSystem.getUpgradeLevel('overdrive');

    this.maxShield = CONFIG.UPGRADES.shields.shieldCaps[this.shieldsLevel - 1] || 100;
    this.magnetRadius = CONFIG.UPGRADES.magnet.radii[this.magnetLevel] || 0;
  }

  reset() {
    this.applyUpgrades();
    this.position.set(0, 0.9, 0);
    this.prevPosition.copy(this.position);
    this.renderPosition.copy(this.position);
    this.root.position.copy(this.position);
    this.root.visible = true;
    this.meshGroup.position.set(0, 0, 0);
    this.meshGroup.rotation.set(0, 0, 0);
    this.lateralVelocity = 0;
    this.forwardVelocity = CONFIG.PHYSICS.BASE_SPEED;
    this.roll = 0;
    this.prevRoll = 0;
    this.pitch = 0;
    this.prevPitch = 0;
    this.yaw = 0;
    this.prevYaw = 0;
    this.shield = this.maxShield;
    this.boostEnergy = 100;
    this.empCharge = 100;
    this.empWaveTimer = 0;
    if (this.empRingMesh) this.empRingMesh.visible = false;
    this.isBoosting = false;
    this.isBraking = false;
    this.isInvulnerable = false;
    this.invulnerableTimer = 0;
    eventBus.emit(Events.SHIELD_UPDATE, 100);
    eventBus.emit(Events.BOOST_UPDATE, false);
    eventBus.emit(Events.EMP_UPDATE, 100);
  }

  savePrevState() {
    this.prevPosition.copy(this.position);
    this.prevRoll = this.roll;
    this.prevPitch = this.pitch;
    this.prevYaw = this.yaw;
  }

  interpolate(alpha, rawDt) {
    // Blend previous fixed step state -> current fixed step state (§4.1 & §12)
    this.renderPosition.lerpVectors(this.prevPosition, this.position, alpha);
    this.root.position.copy(this.renderPosition);

    this.meshGroup.rotation.z = this.prevRoll + (this.roll - this.prevRoll) * alpha;
    this.meshGroup.rotation.x = this.prevPitch + (this.pitch - this.prevPitch) * alpha;
    this.meshGroup.rotation.y = this.prevYaw + (this.yaw - this.prevYaw) * alpha;

    // Update Hexagonal Shield Shader Uniforms (§3.2)
    this.shieldMat.uniforms.uTime.value += rawDt;
    this.shieldMat.uniforms.uImpact.value *= Math.exp(-6.0 * rawDt);
    this.shieldMat.uniforms.uShieldIntegrity.value = Math.max(0, this.shield / this.maxShield);
    this.shieldDome.visible = this.shield > 0;

    // Update Expanding EMP Shockwave Ring Visual
    if (this.empWaveTimer > 0) {
      this.empWaveTimer -= rawDt;
      const progress = 1.0 - Math.max(0, this.empWaveTimer / 0.55);
      const scale = 1.0 + progress * 28.0;
      this.empRingMesh.scale.set(scale, scale, 1);
      this.empRingMat.opacity = (1.0 - progress) * 0.9;
      if (this.empWaveTimer <= 0) {
        this.empRingMesh.visible = false;
      }
    }

    // Subtle engine hover bobbing
    this.meshGroup.position.y = Math.sin(performance.now() * 0.005) * 0.06;
  }

  updateHangar(dt) {
    this.meshGroup.position.y = Math.sin(performance.now() * 0.003) * 0.08;
    this.meshGroup.rotation.y = Math.sin(performance.now() * 0.001) * 0.05;
    this.shieldMat.uniforms.uTime.value += dt;
    this.shieldMat.uniforms.uImpact.value *= Math.exp(-6.0 * dt);
    this.shieldMat.uniforms.uShieldIntegrity.value = 1.0;
  }

  update(dt, inputSteer, inputBoost, inputBrake) {
    // 1. Invulnerability Timer
    if (this.invulnerableTimer > 0) {
      this.invulnerableTimer -= dt;
      this.root.visible = Math.floor(performance.now() / 80) % 2 === 0;
      if (this.invulnerableTimer <= 0) {
        this.isInvulnerable = false;
        this.root.visible = true;
      }
    }

    // 2. Boost & Brake Mechanics with Overdrive Cooler Upgrades
    this.isBoosting = inputBoost && this.boostEnergy > 5;
    this.isBraking = inputBrake && !this.isBoosting;

    if (this.isBoosting) {
      // Overdrive cooler reduces consumption by 15% per tier above 1
      const drainMult = Math.max(0.65, 1 - (this.overdriveLevel - 1) * 0.15);
      this.boostEnergy = Math.max(0, this.boostEnergy - dt * 28 * drainMult);
      const targetSpeed = CONFIG.PHYSICS.BOOST_SPEED * (this.config.speed / 80);
      this.forwardVelocity += (targetSpeed - this.forwardVelocity) * Math.min(1, dt * 5);
      eventBus.emit(Events.BOOST_UPDATE, true);
    } else {
      // Overdrive cooler increases recharge by 25% per tier above 1
      const rechargeMult = 1 + (this.overdriveLevel - 1) * 0.25;
      this.boostEnergy = Math.min(100, this.boostEnergy + dt * 14 * rechargeMult);
      if (this.isBraking) {
        const minSpeed = CONFIG.PHYSICS.BASE_SPEED * 0.65;
        this.forwardVelocity += (minSpeed - this.forwardVelocity) * Math.min(1, dt * 4);
      } else {
        const baseSpeed = CONFIG.PHYSICS.BASE_SPEED * (this.config.speed / 85);
        this.forwardVelocity += (baseSpeed - this.forwardVelocity) * Math.min(1, dt * 2.5);
      }
      eventBus.emit(Events.BOOST_UPDATE, false);
    }

    // Passive EMP Capacitor trickle charge
    if (this.empCharge < 100) {
      this.empCharge = Math.min(100, this.empCharge + dt * 3.0);
      eventBus.emit(Events.EMP_UPDATE, this.empCharge);
    }

    // 3. Lateral Steering & 3D Rollercoaster Highway Physics (§3.3 & §4.1)
    const trackInfo = trackManager.getTrackTransform(this.position.z);
    this.position.y = trackInfo.y + 0.9;

    const steerFactor = (this.config.agility / 85) * CONFIG.PHYSICS.STEER_SPEED;
    const targetLatVel = inputSteer * steerFactor;
    this.lateralVelocity += (targetLatVel - this.lateralVelocity) * (1 - Math.exp(-12 * dt));

    this.position.x += this.lateralVelocity * dt;
    // Bound player within track boundaries relative to highway curve center
    const minX = trackInfo.x - CONFIG.PHYSICS.MAX_LANE_X;
    const maxX = trackInfo.x + CONFIG.PHYSICS.MAX_LANE_X;
    this.position.x = Math.max(minX, Math.min(maxX, this.position.x));

    // Forward progression
    this.position.z -= this.forwardVelocity * dt;

    // Banking physics combines lateral steer roll with track banking angle!
    const targetRoll = -this.lateralVelocity * 0.045 + trackInfo.roll;
    this.roll += (targetRoll - this.roll) * (1 - Math.exp(-10 * dt));

    const targetPitch = (this.isBoosting ? 0.08 : (this.isBraking ? -0.06 : 0)) + trackInfo.pitch;
    this.pitch += (targetPitch - this.pitch) * (1 - Math.exp(-8 * dt));
    this.yaw = trackInfo.yaw;
  }

  triggerShieldImpact(intensity = 1.0) {
    if (this.shieldMat) {
      this.shieldMat.uniforms.uImpact.value = Math.max(this.shieldMat.uniforms.uImpact.value, intensity);
    }
  }

  takeDamage(amount) {
    if (this.isInvulnerable) return false;

    // Titan heavy shield resistance bonus
    const damageReduction = (this.config.shield - 70) * 0.003;
    const actualDamage = Math.max(10, amount * (1 - damageReduction));

    this.shield = Math.max(0, this.shield - actualDamage);
    this.isInvulnerable = true;
    this.invulnerableTimer = 1.4; // 1.4s grace period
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
    this.boostEnergy = Math.min(100, this.boostEnergy + amount);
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
