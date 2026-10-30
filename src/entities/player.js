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
    this.position = new THREE.Vector3(0, 0.45, 0);
    this.prevPosition = new THREE.Vector3(0, 0.45, 0);
    this.renderPosition = new THREE.Vector3(0, 0.45, 0);
    this.lateralVelocity = 0;
    this.forwardVelocity = CONFIG.PHYSICS.BASE_SPEED;
    this.roll = 0;
    this.prevRoll = 0;
    this.pitch = 0;
    this.prevPitch = 0;
    this.yaw = 0;
    this.prevYaw = 0;
    this.steerAngle = 0;
    this.wheelSpin = 0;
    this.maxShield = 100;
    this.shield = 100;
    this.boostEnergy = 100;
    this.empCharge = 100; // 0-100% EMP Nova Tactical Capacitor (§4.3)
    this.empWaveTimer = 0;
    this.isBoosting = false;
    this.isBraking = false;
    this.isInvulnerable = false;
    this.invulnerableTimer = 0;
    this.hitboxRadius = 1.35;

    // Tech Lab Upgrades
    this.cannonsLevel = 1;
    this.shieldsLevel = 1;
    this.magnetLevel = 0;
    this.magnetRadius = 0;
    this.overdriveLevel = 1;
    this.applyUpgrades();

    // Glowing Engine Thruster Meshes, Wheels & Brake Lights
    this.thrusterGlows = [];
    this.allWheels = [];
    this.frontWheelPivots = [];
    this.brakeLights = [];
    this.shipMeshes = [];

    // Sleek Ellipsoid Hexagonal Energy Shield Contour (§3.2)
    this.shieldMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(HexShieldShader.uniforms),
      vertexShader: HexShieldShader.vertexShader,
      fragmentShader: HexShieldShader.fragmentShader,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const shieldGeo = new THREE.SphereGeometry(2.15, 24, 18);
    shieldGeo.scale(0.76, 0.44, 1.25);
    this.shieldDome = new THREE.Mesh(shieldGeo, this.shieldMat);
    this.shieldDome.position.set(0, 0.35, 0);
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

  _createCyberWheel(radius, width, rimMat, tireMat) {
    const wheelGroup = new THREE.Group();

    // Rubber Slick Tire
    const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 18);
    tireGeo.rotateZ(Math.PI / 2);
    const tire = new THREE.Mesh(tireGeo, tireMat);
    wheelGroup.add(tire);

    // Glowing Outer & Inner Neon Rim Rings
    const rimGeo = new THREE.RingGeometry(radius * 0.56, radius * 0.84, 18);
    rimGeo.rotateY(Math.PI / 2);
    const rimOut = new THREE.Mesh(rimGeo, rimMat);
    rimOut.position.x = width * 0.51;
    const rimIn = new THREE.Mesh(rimGeo, rimMat);
    rimIn.position.x = -width * 0.51;
    wheelGroup.add(rimOut, rimIn);

    // Spokes Crossbar so wheel rotation is visibly crisp at 60-120 FPS
    const spokeGeo = new THREE.BoxGeometry(width * 1.04, radius * 1.35, radius * 0.16);
    const spoke1 = new THREE.Mesh(spokeGeo, rimMat);
    const spoke2 = new THREE.Mesh(spokeGeo, rimMat);
    spoke2.rotation.x = Math.PI / 2;
    wheelGroup.add(spoke1, spoke2);

    this.allWheels.push(wheelGroup);
    return wheelGroup;
  }

  _addFourWheels(group, wheelRadius, wheelWidth, trackHalfWidth, frontZ, rearZ, rimMat, tireMat) {
    const positions = [
      { x: -trackHalfWidth, z: frontZ, isFront: true },
      { x: trackHalfWidth, z: frontZ, isFront: true },
      { x: -trackHalfWidth, z: rearZ, isFront: false },
      { x: trackHalfWidth, z: rearZ, isFront: false }
    ];

    for (let i = 0; i < positions.length; i++) {
      const p = positions[i];
      const w = this._createCyberWheel(wheelRadius, wheelWidth, rimMat, tireMat);
      if (p.isFront) {
        const pivot = new THREE.Group();
        pivot.position.set(p.x, wheelRadius - 0.36, p.z);
        pivot.add(w);
        group.add(pivot);
        this.frontWheelPivots.push(pivot);
      } else {
        w.position.set(p.x, wheelRadius - 0.36, p.z);
        group.add(w);
      }
    }
  }

  _createExtrudedCarProfile(points, width, mat, bevel = 0.05) {
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) {
      shape.lineTo(points[i][0], points[i][1]);
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: width,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 3
    });
    // Extrude along X axis (centered) with profile in (Z, Y)
    geo.rotateY(Math.PI / 2);
    geo.translate(-width * 0.5, 0, 0);
    return new THREE.Mesh(geo, mat);
  }

  _createShipGeometry(def) {
    const group = new THREE.Group();

    // High-tech PBR Car Bodywork & Carbon Materials
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x0c1222,
      metalness: 0.88,
      roughness: 0.2,
    });

    const paintMat = new THREE.MeshPhysicalMaterial({
      color: def.primaryColor,
      metalness: 0.78,
      roughness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      emissive: def.accentColor,
      emissiveIntensity: 0.24,
    });

    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x090b10,
      metalness: 0.2,
      roughness: 0.8,
    });

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x040914,
      metalness: 0.15,
      roughness: 0.05,
      transmission: 0.88,
      transparent: true,
      opacity: 0.88,
    });

    const engineMat = new THREE.MeshBasicMaterial({
      color: this.engineColor,
    });
    this.thrusterGlows.push({ material: engineMat });

    const headlightMat = new THREE.MeshBasicMaterial({ color: 0xe0f8ff });
    const brakeLightMat = new THREE.MeshBasicMaterial({ color: 0xff0044 });
    this.brakeLights.push(brakeLightMat);

    // Neon Underglow Ground Reflection Strip
    const underglowGeo = new THREE.PlaneGeometry(2.05, 3.8);
    underglowGeo.rotateX(-Math.PI / 2);
    const underglowMat = new THREE.MeshBasicMaterial({
      color: this.engineColor,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const underglow = new THREE.Mesh(underglowGeo, underglowMat);
    underglow.position.set(0, -0.32, 0);
    group.add(underglow);
    this.thrusterGlows.push(underglow);

    if (def.id === 0) {
      // ====================================================================
      // 1. APEX V12 GT (Sculpted Wedge Mid-Engine Cyberpunk Hypercar)
      // ====================================================================
      // Lower Carbon Chassis Floor & Side Skirts
      const chassisGeo = new THREE.BoxGeometry(2.04, 0.16, 4.35);
      const chassis = new THREE.Mesh(chassisGeo, bodyMat);
      chassis.position.set(0, -0.16, 0);
      group.add(chassis);

      // Extruded Lamborghini/Quadra Wedge Supercar Silhouette
      const wedgeProfile = [
        [-2.15, -0.12],
        [-2.05, 0.06],
        [-1.15, 0.18],
        [-0.35, 0.52],
        [0.65, 0.50],
        [1.95, 0.24],
        [2.12, -0.08]
      ];
      const wedgeBody = this._createExtrudedCarProfile(wedgeProfile, 1.78, paintMat, 0.06);
      group.add(wedgeBody);

      // Sloped Tinted Glass Windshield & Canopy Insert
      const glassProfile = [
        [-1.08, 0.19],
        [-0.32, 0.54],
        [0.58, 0.52],
        [1.35, 0.32]
      ];
      const canopy = this._createExtrudedCarProfile(glassProfile, 1.38, glassMat, 0.03);
      group.add(canopy);

      // Sculpted Flared Rear & Front Fenders + Neon Side Skirts
      const fenderGeo = new THREE.BoxGeometry(2.08, 0.26, 1.35);
      const frontFender = new THREE.Mesh(fenderGeo, paintMat);
      frontFender.position.set(0, 0.02, -1.28);
      const rearFender = new THREE.Mesh(fenderGeo, paintMat);
      rearFender.position.set(0, 0.06, 1.28);
      const sideNeonGeo = new THREE.BoxGeometry(2.12, 0.04, 2.6);
      const sideNeon = new THREE.Mesh(sideNeonGeo, engineMat);
      sideNeon.position.set(0, -0.18, 0);
      group.add(frontFender, rearFender, sideNeon);

      // Front Carbon Splitter with Neon Lip
      const splitterGeo = new THREE.BoxGeometry(2.1, 0.06, 0.52);
      const splitter = new THREE.Mesh(splitterGeo, engineMat);
      splitter.position.set(0, -0.22, -2.06);
      group.add(splitter);

      // GT Rear Carbon Spoiler Wing & Struts
      const strutGeo = new THREE.BoxGeometry(0.08, 0.42, 0.36);
      const sLeft = new THREE.Mesh(strutGeo, bodyMat);
      sLeft.position.set(-0.68, 0.44, 1.78);
      const sRight = new THREE.Mesh(strutGeo, bodyMat);
      sRight.position.set(0.68, 0.44, 1.78);
      const wingGeo = new THREE.BoxGeometry(2.16, 0.07, 0.46);
      const wing = new THREE.Mesh(wingGeo, paintMat);
      wing.position.set(0, 0.64, 1.86);
      group.add(sLeft, sRight, wing);

      // Cyber LED Headlights (-Z) & Full-Width Rear Brake Light Visor (+Z)
      const hlGeo = new THREE.BoxGeometry(0.56, 0.08, 0.1);
      const hlLeft = new THREE.Mesh(hlGeo, headlightMat);
      hlLeft.position.set(-0.64, 0.08, -2.18);
      const hlRight = new THREE.Mesh(hlGeo, headlightMat);
      hlRight.position.set(0.64, 0.08, -2.18);
      const tailGeo = new THREE.BoxGeometry(1.92, 0.14, 0.08);
      const tailBar = new THREE.Mesh(tailGeo, brakeLightMat);
      tailBar.position.set(0, 0.2, 2.18);
      group.add(hlLeft, hlRight, tailBar);

      // Twin Afterburner Nitro Exhausts
      const exhaustGeo = new THREE.CylinderGeometry(0.15, 0.19, 0.38, 12);
      exhaustGeo.rotateX(Math.PI / 2);
      const ex1 = new THREE.Mesh(exhaustGeo, bodyMat);
      ex1.position.set(-0.42, -0.04, 2.18);
      const ex2 = new THREE.Mesh(exhaustGeo, bodyMat);
      ex2.position.set(0.42, -0.04, 2.18);
      const glowGeo = new THREE.CircleGeometry(0.14, 14);
      const g1 = new THREE.Mesh(glowGeo, engineMat);
      g1.position.set(-0.42, -0.04, 2.38);
      const g2 = new THREE.Mesh(glowGeo, engineMat);
      g2.position.set(0.42, -0.04, 2.38);
      group.add(ex1, ex2, g1, g2);

      // 4 Rotating Neon-Rimmed Hypercar Wheels
      this._addFourWheels(group, 0.38, 0.28, 1.04, -1.32, 1.32, engineMat, tireMat);

    } else if (def.id === 1) {
      // ====================================================================
      // 2. VIPER STRADA (Formula Cyber Open-Wheel Prototype Racer)
      // ====================================================================
      // Sculpted Extruded Formula Monocoque Fuselage
      const formulaProfile = [
        [-2.45, -0.14],
        [-2.25, 0.02],
        [-0.95, 0.16],
        [-0.15, 0.46],
        [0.85, 0.42],
        [1.95, 0.14],
        [2.05, -0.12]
      ];
      const tub = this._createExtrudedCarProfile(formulaProfile, 0.86, paintMat, 0.05);
      group.add(tub);

      // Wide F1 Multi-Element Front Downforce Wing
      const frontWingGeo = new THREE.BoxGeometry(2.22, 0.07, 0.54);
      const frontWing = new THREE.Mesh(frontWingGeo, bodyMat);
      frontWing.position.set(0, -0.2, -2.35);
      const frontStripGeo = new THREE.BoxGeometry(2.24, 0.04, 0.14);
      const frontStrip = new THREE.Mesh(frontStripGeo, engineMat);
      frontStrip.position.set(0, -0.16, -2.55);
      group.add(frontWing, frontStrip);

      // Sculpted Aerodynamic Sidepods with Neon Leading Edge
      const podProfile = [
        [-0.85, -0.14],
        [-0.65, 0.16],
        [1.15, 0.18],
        [1.55, -0.08]
      ];
      const sidepods = this._createExtrudedCarProfile(podProfile, 1.88, bodyMat, 0.04);
      group.add(sidepods);

      // Bubble Fighter-Style Racing Canopy & Shark Fin
      const canopyGeo = new THREE.SphereGeometry(0.46, 14, 10);
      canopyGeo.scale(0.82, 0.52, 1.85);
      const canopy = new THREE.Mesh(canopyGeo, glassMat);
      canopy.position.set(0, 0.34, -0.1);
      const finGeo = new THREE.BoxGeometry(0.06, 0.48, 1.45);
      const sharkFin = new THREE.Mesh(finGeo, engineMat);
      sharkFin.position.set(0, 0.5, 1.1);
      group.add(canopy, sharkFin);

      // High-Downforce Formula Rear Wing & Rain/Brake Light
      const rearWingGeo = new THREE.BoxGeometry(2.04, 0.08, 0.48);
      const rearWing = new THREE.Mesh(rearWingGeo, paintMat);
      rearWing.position.set(0, 0.64, 1.88);
      const tailLight = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.14, 0.08), brakeLightMat);
      tailLight.position.set(0, 0.18, 2.08);
      group.add(rearWing, tailLight);

      // Central Twin-Turbo Plasma Exhaust
      const glow = new THREE.Mesh(new THREE.CircleGeometry(0.22, 16), engineMat);
      glow.position.set(0, 0.05, 2.1);
      group.add(glow);

      // 4 Wide Exposed Formula Slick Tires
      this._addFourWheels(group, 0.4, 0.34, 1.1, -1.42, 1.38, engineMat, tireMat);

    } else {
      // ====================================================================
      // 3. TITAN INTERCEPTOR (Armored Widebody Cyber Muscle V8 GT)
      // ====================================================================
      // Extruded Fastback Cyber-Muscle Silhouette
      const muscleProfile = [
        [-2.25, -0.14],
        [-2.20, 0.20],
        [-0.75, 0.24],
        [-0.20, 0.60],
        [0.85, 0.58],
        [2.10, 0.28],
        [2.22, -0.12]
      ];
      const body = this._createExtrudedCarProfile(muscleProfile, 2.08, paintMat, 0.06);
      group.add(body);

      // Sloped Muscle Windshield & Fastback Glass
      const glassProfile = [
        [-0.70, 0.25],
        [-0.16, 0.62],
        [0.80, 0.60],
        [1.65, 0.32]
      ];
      const cabin = this._createExtrudedCarProfile(glassProfile, 1.68, glassMat, 0.03);
      group.add(cabin);

      // Flared Armored Fender Arches
      const fenderGeo = new THREE.BoxGeometry(2.36, 0.28, 4.15);
      const fenders = new THREE.Mesh(fenderGeo, bodyMat);
      fenders.position.set(0, -0.06, 0);
      group.add(fenders);

      // Supercharger Hood Blower Scoop & Armored Bullbar
      const scoopGeo = new THREE.BoxGeometry(0.76, 0.22, 1.25);
      const scoop = new THREE.Mesh(scoopGeo, bodyMat);
      scoop.position.set(0, 0.32, -1.15);
      const scoopGlow = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.12, 0.08), engineMat);
      scoopGlow.position.set(0, 0.32, -1.78);
      const bullbarGeo = new THREE.BoxGeometry(2.34, 0.22, 0.24);
      const bullbar = new THREE.Mesh(bullbarGeo, engineMat);
      bullbar.position.set(0, -0.04, -2.32);
      group.add(scoop, scoopGlow, bullbar);

      // Quad Cyber Headlights & Full Muscle Taillight Grille
      const hlBar = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.1, 0.08), headlightMat);
      hlBar.position.set(0, 0.14, -2.28);
      const tailBar = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.16, 0.08), brakeLightMat);
      tailBar.position.set(0, 0.18, 2.28);
      const spoiler = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.16, 0.28), bodyMat);
      spoiler.position.set(0, 0.4, 2.14);
      group.add(hlBar, tailBar, spoiler);

      // Quad Nitro Exhaust Pipes
      const glowGeo = new THREE.RingGeometry(0.05, 0.16, 14);
      const g1 = new THREE.Mesh(glowGeo, engineMat);
      g1.position.set(-0.68, -0.08, 2.3);
      const g2 = new THREE.Mesh(glowGeo, engineMat);
      g2.position.set(0.68, -0.08, 2.3);
      group.add(g1, g2);

      // 4 Heavy-Duty Wide Muscle Wheels
      this._addFourWheels(group, 0.42, 0.34, 1.16, -1.38, 1.38, engineMat, tireMat);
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
    this.position.set(0, 0.45, 0);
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
    this.steerAngle = 0;
    this.wheelSpin = 0;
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

    // Spin all 4 hypercar wheels proportional to road velocity & angle front steering pivots
    this.wheelSpin -= this.forwardVelocity * rawDt * 1.45;
    for (let i = 0; i < this.allWheels.length; i++) {
      this.allWheels[i].rotation.x = this.wheelSpin;
    }
    for (let i = 0; i < this.frontWheelPivots.length; i++) {
      this.frontWheelPivots[i].rotation.y = this.steerAngle;
    }

    // Reactive Brake Light intensity when braking / drifting
    const brakeHex = this.isBraking ? 0xff3366 : 0xaa0022;
    for (let i = 0; i < this.brakeLights.length; i++) {
      this.brakeLights[i].color.setHex(brakeHex);
    }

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

    // High-frequency road suspension micro-vibration
    this.meshGroup.position.y = Math.sin(performance.now() * 0.025) * 0.015;
  }

  updateHangar(dt) {
    this.meshGroup.position.y = 0;
    this.meshGroup.rotation.y = Math.sin(performance.now() * 0.0008) * 0.12;
    this.wheelSpin -= dt * 3.5;
    for (let i = 0; i < this.allWheels.length; i++) {
      this.allWheels[i].rotation.x = this.wheelSpin;
    }
    this.shieldMat.uniforms.uTime.value += dt;
    this.shieldMat.uniforms.uImpact.value *= Math.exp(-6.0 * dt);
    this.shieldMat.uniforms.uShieldIntegrity.value = 0.45;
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

    // 2. Nitrous Boost & Drift/Brake Mechanics with Overdrive Cooler Upgrades
    this.isBoosting = inputBoost && this.boostEnergy > 5;
    this.isBraking = inputBrake && !this.isBoosting;

    if (this.isBoosting) {
      const drainMult = Math.max(0.65, 1 - (this.overdriveLevel - 1) * 0.15);
      this.boostEnergy = Math.max(0, this.boostEnergy - dt * 28 * drainMult);
      const targetSpeed = CONFIG.PHYSICS.BOOST_SPEED * (this.config.speed / 80);
      this.forwardVelocity += (targetSpeed - this.forwardVelocity) * Math.min(1, dt * 5);
      eventBus.emit(Events.BOOST_UPDATE, true);
    } else {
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

    // 3. Hypercar Tire-Grip Steering, Drift Yaw & 3D Highway Contour Physics (§3.3 & §4.1)
    const trackInfo = trackManager.getTrackTransform(this.position.z);
    this.position.y = trackInfo.y + 0.45;

    const steerFactor = (this.config.agility / 85) * CONFIG.PHYSICS.STEER_SPEED;
    const targetLatVel = inputSteer * steerFactor;
    const gripLambda = this.isBraking ? 8.5 : 14.0; // Drifting allows smoother slip angle
    this.lateralVelocity += (targetLatVel - this.lateralVelocity) * (1 - Math.exp(-gripLambda * dt));

    this.position.x += this.lateralVelocity * dt;
    // Bound car within track guardrails relative to highway curve center
    const minX = trackInfo.x - CONFIG.PHYSICS.MAX_LANE_X;
    const maxX = trackInfo.x + CONFIG.PHYSICS.MAX_LANE_X;
    this.position.x = Math.max(minX, Math.min(maxX, this.position.x));

    // Forward road progression
    this.position.z -= this.forwardVelocity * dt;

    // Front wheel steering angle & car chassis cornering/drift yaw
    const targetSteerAngle = -inputSteer * 0.38;
    this.steerAngle += (targetSteerAngle - this.steerAngle) * (1 - Math.exp(-16 * dt));

    // Car body roll follows road banking + slight suspension lean
    const targetRoll = -this.lateralVelocity * 0.012 + trackInfo.roll;
    this.roll += (targetRoll - this.roll) * (1 - Math.exp(-12 * dt));

    // Acceleration squat / brake dive + road pitch
    const targetPitch = (this.isBoosting ? 0.035 : (this.isBraking ? -0.045 : 0)) + trackInfo.pitch;
    this.pitch += (targetPitch - this.pitch) * (1 - Math.exp(-10 * dt));

    // Car yaws into turns (amplified when drifting with Shift/S!)
    const driftYawMult = this.isBraking ? 0.026 : 0.015;
    const targetYaw = -this.lateralVelocity * driftYawMult + trackInfo.yaw;
    this.yaw += (targetYaw - this.yaw) * (1 - Math.exp(-12 * dt));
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
