/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — 8-Hypercar Procedural 3D Vehicle Factory & Garage Customizer
 * GEMINI.md §1.2, §3.1 & §3.2 Standard:
 * - Zero external `.glb`/`.gltf` dependencies; 100% deterministic procedural Three.js geometry
 * - 8 Distinct Playable Hypercars + 5 Modular Rim Styles + 6 Active DRS Rear Wings + 8 Liveries
 * - Sculpted extruded profiles, ventilated brake discs, glowing calipers, splitters, diffusers,
 *   exhaust manifolds, and translucent Ghost Car hologram builder
 * - Clean geometry & material caching where shared safely to keep VRAM lean
 */

import * as THREE from 'three';
import { CONFIG } from '../../config/constants.js';
import { createGhostMaterial, createExhaustFlameMaterial, shaderRegistry } from '../../graphics/shaders/shaderLibrary.js';
import { batchStaticMeshes } from '../../graphics/meshBatcher.js';

// ============================================================================
// PART & LIVERY LOOKUP HELPERS
// ============================================================================
export function getWingSpec(wingId) {
  const list = CONFIG.GARAGE_PARTS.AERO_WINGS;
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === wingId) return list[i];
  }
  return list[0];
}

export function getRimSpec(rimId) {
  const list = CONFIG.GARAGE_PARTS.WHEEL_RIMS;
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === rimId) return list[i];
  }
  return list[0];
}

export function getLiverySpec(liveryId) {
  const list = CONFIG.GARAGE_PARTS.LIVERIES;
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === liveryId) return list[i];
  }
  return list[0];
}

// ============================================================================
// SHARED PROCEDURAL MATERIAL PACK BUILDER
// ============================================================================
/**
 * Metallic paint mirrors the studio lights around the scene, tinted by its own colour. With the full
 * colour the reflection is brighter than the bloom threshold, and the car becomes a pale blur.
 * (three.js ignores `envMapIntensity` for `scene.environment`, so the colour carries the factor.)
 */
const PAINT_DEPTH = 0.4;

function createVehicleMaterialPack(shipDef, options = {}) {
  const livery = getLiverySpec(options.liveryId || 'factory');
  const neonHex = options.neonHex || `#${shipDef.accentColor.toString(16).padStart(6, '0')}`;
  const primaryColor = livery.primaryOverride !== null ? livery.primaryOverride : shipDef.primaryColor;
  const stripeColor = livery.id === 'factory' ? shipDef.accentColor : livery.stripeColor;
  const neonColorObj = new THREE.Color(neonHex);

  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x0b101b,
    metalness: 0.85,
    roughness: 0.28
  });

  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    metalness: 0.94,
    roughness: 0.18
  });

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(primaryColor).multiplyScalar(PAINT_DEPTH),
    metalness: livery.id === 'omega_chrome' ? 0.98 : 0.78,
    roughness: livery.id === 'carbon_stealth' ? 0.42 : 0.14,
    clearcoat: livery.id === 'carbon_stealth' ? 0.35 : 0.5,
    clearcoatRoughness: 0.2,
    emissive: stripeColor,
    emissiveIntensity: 0.20
  });

  const secondaryPaintMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(stripeColor).multiplyScalar(PAINT_DEPTH),
    metalness: 0.82,
    roughness: 0.18,
    clearcoat: 0.5,
    clearcoatRoughness: 0.2,
    emissive: stripeColor,
    emissiveIntensity: 0.28
  });

  // Tinted canopy glass. No `transmission`: any visible transmissive material makes
  // three.js re-render the whole opaque scene into a transmission buffer every frame,
  // doubling the draw calls; clear-coated transparent glass looks the same when dark.
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x050b16,
    metalness: 0.15,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    transparent: true,
    opacity: 0.86
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x080a0e,
    metalness: 0.18,
    roughness: 0.84
  });

  const neonMat = new THREE.MeshBasicMaterial({
    color: neonColorObj.clone()
  });

  const headlightMat = new THREE.MeshBasicMaterial({
    color: 0xe8fbff
  });

  const brakeLightMat = new THREE.MeshBasicMaterial({
    color: 0xff0044
  });

  const underglowMat = new THREE.MeshBasicMaterial({
    color: neonColorObj.clone(),
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  const flameMat = createExhaustFlameMaterial(neonColorObj.getHex(), 0xffffff);
  shaderRegistry.register(flameMat);

  return {
    carbonMat,
    titaniumMat,
    paintMat,
    secondaryPaintMat,
    glassMat,
    tireMat,
    neonMat,
    headlightMat,
    brakeLightMat,
    underglowMat,
    flameMat
  };
}

// ============================================================================
// EXTRUDED SILHOUETTE & SCULPTING PRIMITIVES
// ============================================================================
function createExtrudedProfile(points, width, material, bevel = 0.05) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2
  });
  geo.rotateY(Math.PI / 2);
  geo.translate(-width * 0.5, 0, 0);
  return new THREE.Mesh(geo, material);
}

function createExtrudedSideWinglet(points, thickness, material) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false
  });
  geo.rotateY(Math.PI / 2);
  geo.translate(-thickness * 0.5, 0, 0);
  return new THREE.Mesh(geo, material);
}

// ============================================================================
// MODULAR WHEEL & RIM BUILDERS (5 DISTINCT STYLES)
// ============================================================================
function createCustomWheelAssembly(radius, width, rimId, mats, simplified = false) {
  const wheelGroup = new THREE.Group();
  const spinGroup = new THREE.Group();
  wheelGroup.add(spinGroup);

  const segs = simplified ? 14 : 22;

  // 1. Wide Slick Tire Carcass + Chamfered Shoulders
  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, segs);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMesh = new THREE.Mesh(tireGeo, mats.tireMat);
  spinGroup.add(tireMesh);

  if (!simplified) {
    // Ventilated Carbon Brake Rotor inside hub + Fixed Red/Neon Caliper
    const rotorGeo = new THREE.CylinderGeometry(radius * 0.54, radius * 0.54, width * 0.24, 16);
    rotorGeo.rotateZ(Math.PI / 2);
    const rotorMesh = new THREE.Mesh(rotorGeo, mats.titaniumMat);
    spinGroup.add(rotorMesh);

    const caliperGeo = new THREE.BoxGeometry(width * 0.42, radius * 0.45, radius * 0.28);
    const caliper = new THREE.Mesh(caliperGeo, mats.secondaryPaintMat);
    caliper.position.set(0, radius * 0.28, radius * 0.34);
    wheelGroup.add(caliper); // Stationary caliper
  }

  // 2. Outer Neon Rim Lip Ring
  const rimOuterGeo = new THREE.RingGeometry(radius * 0.62, radius * 0.78, segs);
  rimOuterGeo.rotateY(Math.PI / 2);
  const lipOut = new THREE.Mesh(rimOuterGeo, mats.neonMat);
  lipOut.position.x = width * 0.505;
  const lipIn = new THREE.Mesh(rimOuterGeo, mats.neonMat);
  lipIn.position.x = -width * 0.505;
  spinGroup.add(lipOut, lipIn);

  // 3. Rim Style-Specific Spoke Architecture
  const spec = getRimSpec(rimId);
  if (rimId === 'turbo_fan') {
    const discGeo = new THREE.CylinderGeometry(radius * 0.64, radius * 0.64, width * 1.03, 18);
    discGeo.rotateZ(Math.PI / 2);
    spinGroup.add(new THREE.Mesh(discGeo, mats.carbonMat));

    const vaneCount = 8;
    const vaneGeo = new THREE.BoxGeometry(width * 1.06, radius * 1.15, radius * 0.08);
    for (let i = 0; i < vaneCount; i++) {
      const vane = new THREE.Mesh(vaneGeo, mats.titaniumMat);
      vane.rotation.x = (i / vaneCount) * Math.PI;
      spinGroup.add(vane);
    }
  } else if (rimId === 'deep_dish_hex') {
    const barrelGeo = new THREE.CylinderGeometry(radius * 0.68, radius * 0.52, width * 0.96, 6);
    barrelGeo.rotateZ(Math.PI / 2);
    spinGroup.add(new THREE.Mesh(barrelGeo, mats.titaniumMat));

    const spokeGeo = new THREE.BoxGeometry(width * 1.05, radius * 1.28, radius * 0.12);
    for (let i = 0; i < 3; i++) {
      const sp = new THREE.Mesh(spokeGeo, mats.neonMat);
      sp.rotation.x = (i / 3) * Math.PI;
      spinGroup.add(sp);
    }
  } else if (rimId === 'formula_carbon') {
    const spokeGeo = new THREE.BoxGeometry(width * 1.04, radius * 1.24, radius * 0.10);
    for (let i = 0; i < 5; i++) {
      const sp = new THREE.Mesh(spokeGeo, mats.carbonMat);
      sp.rotation.x = (i / 5) * Math.PI * 2;
      spinGroup.add(sp);
    }
    const lockNutGeo = new THREE.CylinderGeometry(radius * 0.16, radius * 0.16, width * 1.12, 8);
    lockNutGeo.rotateZ(Math.PI / 2);
    spinGroup.add(new THREE.Mesh(lockNutGeo, mats.secondaryPaintMat));
  } else if (rimId === 'plasma_orbital') {
    // Hub-less hollow glowing orbital rim
    const ringGeo = new THREE.TorusGeometry(radius * 0.60, radius * 0.07, 8, 22);
    ringGeo.rotateY(Math.PI / 2);
    const orbitOut = new THREE.Mesh(ringGeo, mats.neonMat);
    orbitOut.position.x = width * 0.36;
    const orbitIn = new THREE.Mesh(ringGeo, mats.neonMat);
    orbitIn.position.x = -width * 0.36;
    spinGroup.add(orbitOut, orbitIn);

    const nodeGeo = new THREE.BoxGeometry(width * 1.06, radius * 0.16, radius * 0.16);
    for (let i = 0; i < 3; i++) {
      const ang = (i / 3) * Math.PI * 2;
      const n = new THREE.Mesh(nodeGeo, mats.titaniumMat);
      n.position.set(0, Math.cos(ang) * radius * 0.56, Math.sin(ang) * radius * 0.56);
      spinGroup.add(n);
    }
  } else {
    // Default 'cyber_spoke': Twin crossed Cyber Spokes
    const spokeCount = spec.spokes || 4;
    const spokeGeo = new THREE.BoxGeometry(width * 1.04, radius * 1.25, radius * 0.14);
    for (let i = 0; i < spokeCount; i++) {
      const sp = new THREE.Mesh(spokeGeo, i % 2 === 0 ? mats.neonMat : mats.titaniumMat);
      sp.rotation.x = (i / spokeCount) * Math.PI;
      spinGroup.add(sp);
    }
  }

  return { wheelGroup, spinGroup };
}

function attachAxleWheels(group, configs, rimId, mats, registryOut, simplified = false) {
  for (let i = 0; i < configs.length; i++) {
    const cfg = configs[i];
    const { wheelGroup, spinGroup } = createCustomWheelAssembly(
      cfg.radius,
      cfg.width,
      rimId,
      mats,
      simplified
    );
    registryOut.wheels.push(spinGroup);

    if (cfg.isSteerable) {
      const pivot = new THREE.Group();
      pivot.position.set(cfg.x, cfg.y !== undefined ? cfg.y : (cfg.radius - 0.36), cfg.z);
      if (cfg.camber) {
        wheelGroup.rotation.z = cfg.x < 0 ? cfg.camber : -cfg.camber;
      }
      pivot.add(wheelGroup);
      group.add(pivot);
      registryOut.frontPivots.push(pivot);
    } else {
      wheelGroup.position.set(cfg.x, cfg.y !== undefined ? cfg.y : (cfg.radius - 0.36), cfg.z);
      if (cfg.camber) {
        wheelGroup.rotation.z = cfg.x < 0 ? cfg.camber : -cfg.camber;
      }
      group.add(wheelGroup);
    }
  }
}

// ============================================================================
// MODULAR ACTIVE DRS REAR WING BUILDER (6 DISTINCT STYLES)
// ============================================================================
function attachAeroWing(group, mount, wingId, mats, drsFlapsOut) {
  const wingRoot = new THREE.Group();
  wingRoot.position.set(0, mount.y, mount.z);
  group.add(wingRoot);

  const wSpan = mount.span || 2.18;
  const drsPivot = new THREE.Group();
  drsPivot.position.set(0, 0.26, 0.08);
  wingRoot.add(drsPivot);
  drsFlapsOut.push(drsPivot);

  if (wingId === 'swan_neck_drs') {
    // Top-mounted swan-neck pylons hanging main carbon element from above
    const strutShape = [
      [-0.22, -0.05],
      [-0.08, 0.34],
      [0.20, 0.34],
      [0.10, 0.20],
      [0.02, -0.05]
    ];
    for (const sx of [-0.52, 0.52]) {
      const strut = createExtrudedSideWinglet(strutShape, 0.06, mats.carbonMat);
      strut.position.x = sx;
      wingRoot.add(strut);
    }
    const lowerDeck = new THREE.Mesh(new THREE.BoxGeometry(wSpan * 1.04, 0.05, 0.38), mats.carbonMat);
    lowerDeck.position.set(0, 0.16, 0.02);
    wingRoot.add(lowerDeck);

    const upperFlap = new THREE.Mesh(new THREE.BoxGeometry(wSpan * 1.02, 0.04, 0.22), mats.paintMat);
    drsPivot.add(upperFlap);

    const lip = new THREE.Mesh(new THREE.BoxGeometry(wSpan * 1.03, 0.025, 0.04), mats.neonMat);
    lip.position.z = 0.11;
    drsPivot.add(lip);
  } else if (wingId === 'twin_fin_endurance') {
    const finShape = [
      [-0.45, 0.0],
      [-0.30, 0.36],
      [0.32, 0.36],
      [0.24, 0.0]
    ];
    for (const sx of [-wSpan * 0.48, wSpan * 0.48]) {
      const fin = createExtrudedSideWinglet(finShape, 0.05, mats.secondaryPaintMat);
      fin.position.x = sx;
      wingRoot.add(fin);
    }
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.32, 0.85), mats.carbonMat);
    spine.position.set(0, 0.14, -0.24);
    wingRoot.add(spine);

    const mainBlade = new THREE.Mesh(new THREE.BoxGeometry(wSpan * 0.96, 0.05, 0.32), mats.paintMat);
    drsPivot.add(mainBlade);
  } else if (wingId === 'bosozoku_high') {
    const pylonGeo = new THREE.BoxGeometry(0.08, 0.56, 0.28);
    for (const sx of [-0.74, 0.74]) {
      const py = new THREE.Mesh(pylonGeo, mats.carbonMat);
      py.position.set(sx, 0.18, 0.08);
      py.rotation.x = 0.24;
      wingRoot.add(py);
    }
    const plank = new THREE.Mesh(new THREE.BoxGeometry(wSpan * 1.18, 0.06, 0.42), mats.paintMat);
    drsPivot.position.set(0, 0.46, 0.18);
    drsPivot.add(plank);

    // Tall jagged endplates
    const endGeo = new THREE.BoxGeometry(0.06, 0.48, 0.62);
    for (const sx of [-wSpan * 0.59, wSpan * 0.59]) {
      const end = new THREE.Mesh(endGeo, mats.neonMat);
      end.position.set(sx, 0.12, 0);
      drsPivot.add(end);
    }
  } else if (wingId === 'stealth_delta') {
    // Swept chevron flying wing
    const leftWing = new THREE.Mesh(new THREE.BoxGeometry(wSpan * 0.58, 0.05, 0.34), mats.carbonMat);
    leftWing.position.set(-wSpan * 0.26, 0, 0.08);
    leftWing.rotation.y = 0.28;
    const rightWing = new THREE.Mesh(new THREE.BoxGeometry(wSpan * 0.58, 0.05, 0.34), mats.carbonMat);
    rightWing.position.set(wSpan * 0.26, 0, 0.08);
    rightWing.rotation.y = -0.28;
    drsPivot.add(leftWing, rightWing);

    const neonTrimL = new THREE.Mesh(new THREE.BoxGeometry(wSpan * 0.56, 0.025, 0.04), mats.neonMat);
    neonTrimL.position.set(-wSpan * 0.26, 0.02, 0.24);
    neonTrimL.rotation.y = 0.28;
    const neonTrimR = new THREE.Mesh(new THREE.BoxGeometry(wSpan * 0.56, 0.025, 0.04), mats.neonMat);
    neonTrimR.position.set(wSpan * 0.26, 0.02, 0.24);
    neonTrimR.rotation.y = -0.28;
    drsPivot.add(neonTrimL, neonTrimR);
  } else if (wingId === 'antimatter_halo') {
    // Floating plasma ring aero stabilizer
    const ringGeo = new THREE.TorusGeometry(wSpan * 0.42, 0.045, 8, 24, Math.PI);
    ringGeo.rotateX(Math.PI * 0.35);
    const halo = new THREE.Mesh(ringGeo, mats.neonMat);
    halo.position.set(0, 0.12, 0.05);
    drsPivot.add(halo);

    const bladeL = new THREE.Mesh(new THREE.BoxGeometry(wSpan * 0.36, 0.04, 0.22), mats.paintMat);
    bladeL.position.set(-wSpan * 0.36, -0.02, 0.02);
    bladeL.rotation.z = 0.22;
    const bladeR = new THREE.Mesh(new THREE.BoxGeometry(wSpan * 0.36, 0.04, 0.22), mats.paintMat);
    bladeR.position.set(wSpan * 0.36, -0.02, 0.02);
    bladeR.rotation.z = -0.22;
    drsPivot.add(bladeL, bladeR);
  } else {
    // Stock GT Carbon Spoiler
    const strutGeo = new THREE.BoxGeometry(0.08, 0.38, 0.32);
    for (const sx of [-0.66, 0.66]) {
      const s = new THREE.Mesh(strutGeo, mats.carbonMat);
      s.position.set(sx, 0.06, -0.04);
      wingRoot.add(s);
    }
    const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(wSpan, 0.065, 0.44), mats.paintMat);
    drsPivot.add(wingBlade);

    const endPlateGeo = new THREE.BoxGeometry(0.04, 0.26, 0.50);
    for (const sx of [-wSpan * 0.51, wSpan * 0.51]) {
      const ep = new THREE.Mesh(endPlateGeo, mats.secondaryPaintMat);
      ep.position.set(sx, 0, 0);
      drsPivot.add(ep);
    }
  }
}

// ============================================================================
// EXHAUST MANIFOLD + ANIMATED MACH SHOCK-DIAMOND FLAME CONES
// ============================================================================
function attachExhaustCluster(group, coords, radius, mats, thrusterFlamesOut) {
  const nozzleGeo = new THREE.CylinderGeometry(radius * 0.92, radius * 1.15, 0.34, 12);
  nozzleGeo.rotateX(Math.PI / 2);

  const glowRingGeo = new THREE.CircleGeometry(radius * 0.85, 14);
  const coneGeo = new THREE.ConeGeometry(radius * 0.92, 1.35, 12, 1, true);
  coneGeo.rotateX(-Math.PI / 2);
  coneGeo.translate(0, 0, 0.68);

  for (let i = 0; i < coords.length; i++) {
    const [ex, ey, ez] = coords[i];
    const pipe = new THREE.Mesh(nozzleGeo, mats.titaniumMat);
    pipe.position.set(ex, ey, ez);
    group.add(pipe);

    const coreGlow = new THREE.Mesh(glowRingGeo, mats.neonMat);
    coreGlow.position.set(ex, ey, ez + 0.18);
    group.add(coreGlow);

    const flameMesh = new THREE.Mesh(coneGeo, mats.flameMat);
    flameMesh.position.set(ex, ey, ez + 0.18);
    group.add(flameMesh);
    thrusterFlamesOut.push(flameMesh);
  }
}

// ============================================================================
// INDIVIDUAL HYPERCAR SCULPTING BUILDERS (VEHICLES 0..7)
// ============================================================================
function buildApexV12(group, mats, out, options) {
  // 1. Wide Carbon Splitter & Flat Undertray
  const tray = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.14, 4.42), mats.carbonMat);
  tray.position.set(0, -0.17, 0);
  group.add(tray);

  const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.05, 0.56), mats.neonMat);
  splitter.position.set(0, -0.22, -2.08);
  group.add(splitter);

  // 2. Sculpted Mid-Engine Wedge Monocoque
  const wedgeProfile = [
    [-2.20, -0.11],
    [-2.08, 0.08],
    [-1.12, 0.21],
    [-0.34, 0.54],
    [0.64, 0.52],
    [1.96, 0.26],
    [2.16, -0.07]
  ];
  group.add(createExtrudedProfile(wedgeProfile, 1.78, mats.paintMat, 0.06));

  // 3. Wrap-Around Fighter Canopy Glass
  const glassProfile = [
    [-1.08, 0.22],
    [-0.30, 0.56],
    [0.56, 0.54],
    [1.34, 0.34]
  ];
  group.add(createExtrudedProfile(glassProfile, 1.38, mats.glassMat, 0.03));

  // 4. Muscular Haunches, Side Intakes & Neon Skirts
  const fenderGeo = new THREE.BoxGeometry(2.12, 0.27, 1.36);
  const fFender = new THREE.Mesh(fenderGeo, mats.paintMat);
  fFender.position.set(0, 0.02, -1.28);
  const rFender = new THREE.Mesh(fenderGeo, mats.paintMat);
  rFender.position.set(0, 0.07, 1.30);
  const skirtNeon = new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.04, 2.75), mats.neonMat);
  skirtNeon.position.set(0, -0.18, 0);
  group.add(fFender, rFender, skirtNeon);

  // Rear V12 Engine Glass Bay Louvers
  const louverGeo = new THREE.BoxGeometry(0.92, 0.04, 0.14);
  for (let i = 0; i < 4; i++) {
    const l = new THREE.Mesh(louverGeo, mats.carbonMat);
    l.position.set(0, 0.44 - i * 0.045, 0.88 + i * 0.24);
    l.rotation.x = 0.22;
    group.add(l);
  }

  // Front Dive Canards
  for (const sx of [-1.06, 1.06]) {
    const canard = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.03, 0.34), mats.carbonMat);
    canard.position.set(sx, -0.05, -1.92);
    canard.rotation.z = sx < 0 ? 0.25 : -0.25;
    group.add(canard);
  }

  // 5. Cyber LED Headlight Blades & Full-Width Rear Brake Bar
  for (const sx of [-0.66, 0.66]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.07, 0.11), mats.headlightMat);
    hl.position.set(sx, 0.08, -2.20);
    hl.rotation.y = sx < 0 ? 0.14 : -0.14;
    group.add(hl);
  }
  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.12, 0.08), mats.brakeLightMat);
  tailBar.position.set(0, 0.22, 2.20);
  group.add(tailBar);

  // 6. Diffuser Fins + Quad Exhausts + Active Wing + 4 Wheels
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.18, 0.35), mats.carbonMat);
  diffuser.position.set(0, -0.18, 2.12);
  group.add(diffuser);

  attachExhaustCluster(group, [[-0.45, -0.03, 2.16], [0.45, -0.03, 2.16]], 0.15, mats, out.thrusterFlames);
  attachAeroWing(group, { y: 0.40, z: 1.88, span: 2.18 }, options.wingId, mats, out.drsFlaps);
  attachAxleWheels(
    group,
    [
      { x: -1.04, z: -1.34, radius: 0.38, width: 0.28, isSteerable: true },
      { x: 1.04, z: -1.34, radius: 0.38, width: 0.28, isSteerable: true },
      { x: -1.07, z: 1.34, radius: 0.41, width: 0.34, isSteerable: false },
      { x: 1.07, z: 1.34, radius: 0.41, width: 0.34, isSteerable: false }
    ],
    options.rimId,
    mats,
    out,
    options.simplified
  );
}

function buildViperStrada(group, mats, out, options) {
  // 1. Ultra-Slim F1 Monocoque Tub & Nose Cone
  const formulaProfile = [
    [-2.52, -0.14],
    [-2.30, 0.04],
    [-0.96, 0.17],
    [-0.14, 0.46],
    [0.86, 0.44],
    [1.98, 0.15],
    [2.10, -0.12]
  ];
  group.add(createExtrudedProfile(formulaProfile, 0.84, mats.paintMat, 0.05));

  // 2. Multi-Element Ground-Effect Front Wing with Endplates
  const frontPlane = new THREE.Mesh(new THREE.BoxGeometry(2.28, 0.06, 0.56), mats.carbonMat);
  frontPlane.position.set(0, -0.21, -2.36);
  const frontFlap = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.04, 0.16), mats.neonMat);
  frontFlap.position.set(0, -0.15, -2.54);
  frontFlap.rotation.x = 0.2;
  group.add(frontPlane, frontFlap);

  for (const sx of [-1.14, 1.14]) {
    const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.28, 0.62), mats.secondaryPaintMat);
    endplate.position.set(sx, -0.10, -2.35);
    group.add(endplate);
  }

  // 3. Undercut Venturi Sidepods + Bargeboards + Neon Trim
  const podProfile = [
    [-0.86, -0.14],
    [-0.64, 0.18],
    [1.16, 0.20],
    [1.56, -0.07]
  ];
  group.add(createExtrudedProfile(podProfile, 1.88, mats.carbonMat, 0.04));

  const sideTrimL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 2.15), mats.neonMat);
  sideTrimL.position.set(-0.96, -0.02, 0.25);
  const sideTrimR = sideTrimL.clone();
  sideTrimR.position.x = 0.96;
  group.add(sideTrimL, sideTrimR);

  // 4. Open-Cockpit Cyber Halo + Tinted Bubble Visor + Dorsal Shark Fin
  const canopyGeo = new THREE.SphereGeometry(0.44, 14, 10);
  canopyGeo.scale(0.80, 0.52, 1.85);
  const canopy = new THREE.Mesh(canopyGeo, mats.glassMat);
  canopy.position.set(0, 0.35, -0.12);
  group.add(canopy);

  const haloGeo = new THREE.TorusGeometry(0.38, 0.038, 6, 16, Math.PI * 1.1);
  haloGeo.rotateX(Math.PI * 0.45);
  const halo = new THREE.Mesh(haloGeo, mats.titaniumMat);
  halo.position.set(0, 0.42, -0.16);
  group.add(halo);

  const sharkFin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.48, 1.48), mats.neonMat);
  sharkFin.position.set(0, 0.52, 1.12);
  group.add(sharkFin);

  // Nose Laser Strip + F1 Rain/Brake Beacon
  const noseLight = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.05, 0.08), mats.headlightMat);
  noseLight.position.set(0, -0.04, -2.52);
  const rainLight = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.10), mats.brakeLightMat);
  rainLight.position.set(0, 0.12, 2.12);
  group.add(noseLight, rainLight);

  attachExhaustCluster(group, [[0, 0.06, 2.08]], 0.22, mats, out.thrusterFlames);
  attachAeroWing(group, { y: 0.42, z: 1.92, span: 2.08 }, options.wingId, mats, out.drsFlaps);
  attachAxleWheels(
    group,
    [
      { x: -1.12, z: -1.46, radius: 0.40, width: 0.34, isSteerable: true },
      { x: 1.12, z: -1.46, radius: 0.40, width: 0.34, isSteerable: true },
      { x: -1.14, z: 1.40, radius: 0.43, width: 0.40, isSteerable: false },
      { x: 1.14, z: 1.40, radius: 0.43, width: 0.40, isSteerable: false }
    ],
    options.rimId,
    mats,
    out,
    options.simplified
  );
}

function buildTitanInterceptor(group, mats, out, options) {
  // 1. Armored Cyber Muscle Fastback Profile
  const muscleProfile = [
    [-2.28, -0.14],
    [-2.22, 0.22],
    [-0.76, 0.26],
    [-0.18, 0.62],
    [0.88, 0.60],
    [2.12, 0.30],
    [2.24, -0.11]
  ];
  group.add(createExtrudedProfile(muscleProfile, 2.08, mats.paintMat, 0.06));

  const glassProfile = [
    [-0.70, 0.27],
    [-0.14, 0.64],
    [0.82, 0.62],
    [1.66, 0.33]
  ];
  group.add(createExtrudedProfile(glassProfile, 1.66, mats.glassMat, 0.03));

  // 2. Riveted Widebody Overfenders
  const fenderBox = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.28, 4.18), mats.carbonMat);
  fenderBox.position.set(0, -0.06, 0);
  group.add(fenderBox);

  // 3. Exposed Chrome Supercharger Blower & Neon Intake Butterfly
  const blowerBlock = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.26, 1.15), mats.titaniumMat);
  blowerBlock.position.set(0, 0.34, -1.24);
  const intakeScoop = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.14, 0.14), mats.neonMat);
  intakeScoop.position.set(0, 0.38, -1.82);
  group.add(blowerBlock, intakeScoop);

  // 4. Heavy Spiked Kinetic Ramming Bullbar
  const bullbarMain = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.24, 0.26), mats.titaniumMat);
  bullbarMain.position.set(0, -0.04, -2.35);
  const bullbarNeon = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.08, 0.08), mats.neonMat);
  bullbarNeon.position.set(0, -0.04, -2.49);
  group.add(bullbarMain, bullbarNeon);

  // 5. Rear Window Armored Slats + Full LED Taillight Grille
  for (let i = 0; i < 4; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.04, 0.18), mats.carbonMat);
    slat.position.set(0, 0.56 - i * 0.06, 1.04 + i * 0.22);
    slat.rotation.x = 0.25;
    group.add(slat);
  }

  const hlBar = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.11, 0.08), mats.headlightMat);
  hlBar.position.set(0, 0.14, -2.30);
  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.16, 0.08), mats.brakeLightMat);
  tailBar.position.set(0, 0.18, 2.28);
  group.add(hlBar, tailBar);

  attachExhaustCluster(
    group,
    [[-0.72, -0.09, 2.26], [-0.46, -0.09, 2.26], [0.46, -0.09, 2.26], [0.72, -0.09, 2.26]],
    0.13,
    mats,
    out.thrusterFlames
  );
  attachAeroWing(group, { y: 0.34, z: 2.04, span: 2.26 }, options.wingId, mats, out.drsFlaps);
  attachAxleWheels(
    group,
    [
      { x: -1.16, z: -1.38, radius: 0.42, width: 0.34, isSteerable: true },
      { x: 1.16, z: -1.38, radius: 0.42, width: 0.34, isSteerable: true },
      { x: -1.18, z: 1.38, radius: 0.44, width: 0.38, isSteerable: false },
      { x: 1.18, z: 1.38, radius: 0.44, width: 0.38, isSteerable: false }
    ],
    options.rimId,
    mats,
    out,
    options.simplified
  );
}

function buildValkyrieZero(group, mats, out, options) {
  // Le Mans Hyper-Prototype with twin tunnel arches & LMP central spine
  const protoProfile = [
    [-2.42, -0.13],
    [-2.18, 0.14],
    [-1.25, 0.20],
    [-0.42, 0.56],
    [0.54, 0.56],
    [1.62, 0.34],
    [2.16, 0.14],
    [2.20, -0.10]
  ];
  group.add(createExtrudedProfile(protoProfile, 0.96, mats.paintMat, 0.05));

  // Twin Sculpted Venturi Fender Pods
  const pontoonProfile = [
    [-2.35, -0.14],
    [-2.20, 0.16],
    [-1.20, 0.22],
    [1.45, 0.20],
    [2.15, 0.10],
    [2.15, -0.12]
  ];
  for (const sx of [-0.82, 0.82]) {
    const pod = createExtrudedProfile(pontoonProfile, 0.52, mats.carbonMat, 0.04);
    pod.position.x = sx;
    group.add(pod);

    const podNeon = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 3.85), mats.neonMat);
    podNeon.position.set(sx * 1.24, -0.06, -0.1);
    group.add(podNeon);
  }

  // Fighter Teardrop Canopy + Roof Intake Scoop
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.48, 16, 12), mats.glassMat);
  canopy.scale.set(0.95, 0.58, 2.2);
  canopy.position.set(0, 0.38, -0.08);
  group.add(canopy);

  const dorsalFin = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.44, 1.88), mats.secondaryPaintMat);
  dorsalFin.position.set(0, 0.48, 1.08);
  group.add(dorsalFin);

  // Twin Vertical Headlight Laser Strips + Wrap-around Tail Blade
  for (const sx of [-0.84, 0.84]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.28, 0.12), mats.headlightMat);
    hl.position.set(sx, 0.05, -2.36);
    hl.rotation.x = -0.35;
    group.add(hl);
  }
  const tailBlade = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.07, 0.08), mats.brakeLightMat);
  tailBlade.position.set(0, 0.22, 2.22);
  group.add(tailBlade);

  attachExhaustCluster(group, [[0, 0.02, 2.18]], 0.22, mats, out.thrusterFlames);
  attachAeroWing(group, { y: 0.42, z: 2.02, span: 2.22 }, options.wingId || 'twin_fin_endurance', mats, out.drsFlaps);
  attachAxleWheels(
    group,
    [
      { x: -1.04, z: -1.44, radius: 0.39, width: 0.30, isSteerable: true },
      { x: 1.04, z: -1.44, radius: 0.39, width: 0.30, isSteerable: true },
      { x: -1.06, z: 1.42, radius: 0.42, width: 0.36, isSteerable: false },
      { x: 1.06, z: 1.42, radius: 0.42, width: 0.36, isSteerable: false }
    ],
    options.rimId,
    mats,
    out,
    options.simplified
  );
}

function buildKitsuneDriftR(group, mats, out, options) {
  // Bosozoku Cyber Drift Coupe with dramatic front chin & cambered stance
  const coupeProfile = [
    [-2.18, -0.14],
    [-2.14, 0.16],
    [-0.86, 0.22],
    [-0.22, 0.58],
    [0.72, 0.58],
    [1.68, 0.28],
    [2.12, 0.22],
    [2.14, -0.12]
  ];
  group.add(createExtrudedProfile(coupeProfile, 1.88, mats.paintMat, 0.05));

  const glassProfile = [
    [-0.80, 0.24],
    [-0.18, 0.60],
    [0.68, 0.59],
    [1.48, 0.32]
  ];
  group.add(createExtrudedProfile(glassProfile, 1.46, mats.glassMat, 0.03));

  // Extended Bosozoku Front Chin Splitter + Exposed Oil Cooler Grille
  const chin = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.05, 0.72), mats.neonMat);
  chin.position.set(0, -0.22, -2.14);
  group.add(chin);

  const intercooler = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.22, 0.12), mats.titaniumMat);
  intercooler.position.set(0, -0.08, -2.18);
  group.add(intercooler);

  // Bolt-on Flared Widebody Overfenders
  for (const zOff of [-1.28, 1.28]) {
    const flare = new THREE.Mesh(new THREE.BoxGeometry(2.30, 0.24, 1.18), mats.carbonMat);
    flare.position.set(0, -0.02, zOff);
    group.add(flare);
  }

  // Dual Angled Shotgun Bosozoku Exhausts sticking upwards at rear!
  for (const sx of [-0.52, -0.36]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.95, 10), mats.titaniumMat);
    pipe.position.set(sx, 0.18, 2.28);
    pipe.rotation.x = 0.85;
    group.add(pipe);
  }

  // Pop-up Cyber Slit Headlights & Wide Tailbar
  const hlBar = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.09, 0.08), mats.headlightMat);
  hlBar.position.set(0, 0.14, -2.18);
  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.13, 0.08), mats.brakeLightMat);
  tailBar.position.set(0, 0.17, 2.16);
  group.add(hlBar, tailBar);

  attachExhaustCluster(group, [[0.52, -0.08, 2.16]], 0.14, mats, out.thrusterFlames);
  attachAeroWing(group, { y: 0.36, z: 1.98, span: 2.24 }, options.wingId || 'bosozoku_high', mats, out.drsFlaps);
  attachAxleWheels(
    group,
    [
      { x: -1.14, z: -1.32, radius: 0.37, width: 0.30, isSteerable: true, camber: 0.12 },
      { x: 1.14, z: -1.32, radius: 0.37, width: 0.30, isSteerable: true, camber: 0.12 },
      { x: -1.16, z: 1.32, radius: 0.39, width: 0.34, isSteerable: false, camber: 0.10 },
      { x: 1.16, z: 1.32, radius: 0.39, width: 0.34, isSteerable: false, camber: 0.10 }
    ],
    options.rimId,
    mats,
    out,
    options.simplified
  );
}

function buildSpectrePhantom(group, mats, out, options) {
  // Faceted Stealth Fighter-Inspired Mag-Lev Hypercar
  const stealthHullGeo = new THREE.ConeGeometry(1.42, 4.75, 4);
  stealthHullGeo.rotateX(-Math.PI / 2);
  stealthHullGeo.rotateZ(Math.PI / 4);
  stealthHullGeo.scale(1.15, 0.36, 1.0);
  const hull = new THREE.Mesh(stealthHullGeo, mats.paintMat);
  hull.position.set(0, 0.08, 0);
  group.add(hull);

  // Swept Stealth Winglets
  for (const sx of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.06, 2.2), mats.carbonMat);
    wing.position.set(sx * 0.92, -0.02, 0.65);
    wing.rotation.y = sx * 0.42;
    wing.rotation.z = sx * -0.14;
    group.add(wing);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.03, 0.06), mats.neonMat);
    trim.position.set(sx * 0.96, -0.01, 1.66);
    trim.rotation.y = sx * 0.42;
    group.add(trim);
  }

  // Faceted Angular Stealth Canopy
  const canopyGeo = new THREE.OctahedronGeometry(0.62, 0);
  canopyGeo.scale(0.95, 0.44, 1.9);
  const canopy = new THREE.Mesh(canopyGeo, mats.glassMat);
  canopy.position.set(0, 0.28, -0.25);
  group.add(canopy);

  // Glowing Stealth Edge Chevrons
  const chevron = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.05, 0.10), mats.headlightMat);
  chevron.position.set(0, 0.02, -2.18);
  const tailSlit = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.08, 0.08), mats.brakeLightMat);
  tailSlit.position.set(0, 0.08, 2.18);
  group.add(chevron, tailSlit);

  attachExhaustCluster(group, [[-0.48, 0.0, 2.15], [0.48, 0.0, 2.15]], 0.18, mats, out.thrusterFlames);
  attachAeroWing(group, { y: 0.30, z: 1.95, span: 2.14 }, options.wingId || 'stealth_delta', mats, out.drsFlaps);
  attachAxleWheels(
    group,
    [
      { x: -1.06, z: -1.28, radius: 0.37, width: 0.26, isSteerable: true },
      { x: 1.06, z: -1.28, radius: 0.37, width: 0.26, isSteerable: true },
      { x: -1.12, z: 1.24, radius: 0.39, width: 0.30, isSteerable: false },
      { x: 1.12, z: 1.24, radius: 0.39, width: 0.30, isSteerable: false }
    ],
    options.rimId || 'plasma_orbital',
    mats,
    out,
    options.simplified
  );
}

function buildJuggernaut6x6(group, mats, out, options) {
  // Heavy 6-Wheeled Armored Assault Crawler + Twin Roof Weapon Battery
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.34, 0.44, 4.95), mats.carbonMat);
  chassis.position.set(0, -0.02, 0);
  group.add(chassis);

  const cabProfile = [
    [-2.42, 0.08],
    [-2.20, 0.46],
    [-0.95, 0.56],
    [-0.40, 0.88],
    [0.95, 0.86],
    [2.32, 0.52],
    [2.42, 0.08]
  ];
  group.add(createExtrudedProfile(cabProfile, 2.10, mats.paintMat, 0.06));

  const visor = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.22, 0.65), mats.glassMat);
  visor.position.set(0, 0.64, -0.78);
  visor.rotation.x = -0.35;
  group.add(visor);

  // Heavy Siege Plow Ram + Roof LED Lightbar
  const plow = new THREE.Mesh(new THREE.BoxGeometry(2.54, 0.36, 0.36), mats.titaniumMat);
  plow.position.set(0, -0.05, -2.56);
  const plowNeon = new THREE.Mesh(new THREE.BoxGeometry(2.48, 0.10, 0.08), mats.neonMat);
  plowNeon.position.set(0, -0.05, -2.75);
  const lightBar = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.12, 0.14), mats.headlightMat);
  lightBar.position.set(0, 0.96, -0.32);
  group.add(plow, plowNeon, lightBar);

  // Roof Twin Plasma Autocannon Turret Pod
  const turretBase = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.54, 0.24, 8), mats.titaniumMat);
  turretBase.position.set(0, 0.98, 0.65);
  const barrelGeo = new THREE.CylinderGeometry(0.06, 0.06, 1.35, 8);
  barrelGeo.rotateX(Math.PI / 2);
  const barrelL = new THREE.Mesh(barrelGeo, mats.secondaryPaintMat);
  barrelL.position.set(-0.18, 1.05, 0.10);
  const barrelR = new THREE.Mesh(barrelGeo, mats.secondaryPaintMat);
  barrelR.position.set(0.18, 1.05, 0.10);
  group.add(turretBase, barrelL, barrelR);

  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.18, 0.08), mats.brakeLightMat);
  tailBar.position.set(0, 0.30, 2.48);
  group.add(tailBar);

  attachExhaustCluster(group, [[-0.78, 0.08, 2.46], [0.78, 0.08, 2.46]], 0.18, mats, out.thrusterFlames);
  attachAeroWing(group, { y: 0.62, z: 2.25, span: 2.36 }, options.wingId, mats, out.drsFlaps);

  // 6 Massive All-Terrain Tactical Tires (Front Steer + Mid Drive + Rear Drive)
  attachAxleWheels(
    group,
    [
      { x: -1.24, z: -1.68, radius: 0.45, width: 0.38, isSteerable: true },
      { x: 1.24, z: -1.68, radius: 0.45, width: 0.38, isSteerable: true },
      { x: -1.24, z: 0.18, radius: 0.45, width: 0.38, isSteerable: false },
      { x: 1.24, z: 0.18, radius: 0.45, width: 0.38, isSteerable: false },
      { x: -1.24, z: 1.72, radius: 0.45, width: 0.38, isSteerable: false },
      { x: 1.24, z: 1.72, radius: 0.45, width: 0.38, isSteerable: false }
    ],
    options.rimId || 'turbo_fan',
    mats,
    out,
    options.simplified
  );
}

function buildSeraphimOmega(group, mats, out, options) {
  // Tier-S Antimatter Singularity Hypercar with floating aero blades & reactor core
  const bodyProfile = [
    [-2.48, -0.14],
    [-2.12, 0.14],
    [-1.18, 0.24],
    [-0.32, 0.54],
    [0.62, 0.52],
    [1.92, 0.24],
    [2.20, -0.06]
  ];
  group.add(createExtrudedProfile(bodyProfile, 1.62, mats.paintMat, 0.06));

  const canopyGeo = new THREE.SphereGeometry(0.56, 18, 14);
  canopyGeo.scale(1.12, 0.48, 2.35);
  const canopy = new THREE.Mesh(canopyGeo, mats.glassMat);
  canopy.position.set(0, 0.36, -0.16);
  group.add(canopy);

  // Visible Antimatter Core Reactor in Mid-Engine Bay
  const coreSphere = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 1), mats.neonMat);
  coreSphere.position.set(0, 0.42, 0.96);
  const coreRing = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.035, 8, 20), mats.secondaryPaintMat);
  coreRing.rotation.x = Math.PI / 3;
  coreRing.position.set(0, 0.42, 0.96);
  group.add(coreSphere, coreRing);

  // Floating Magnetic Aero Strakes
  for (const sx of [-1.14, 1.14]) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.20, 3.65), mats.carbonMat);
    blade.position.set(sx, 0.02, 0.10);
    const bladeGlow = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 3.70), mats.neonMat);
    bladeGlow.position.set(sx * 1.07, 0.02, 0.10);
    group.add(blade, bladeGlow);
  }

  const hlArc = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.07, 0.09), mats.headlightMat);
  hlArc.position.set(0, 0.08, -2.38);
  const tailArc = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.09, 0.08), mats.brakeLightMat);
  tailArc.position.set(0, 0.20, 2.22);
  group.add(hlArc, tailArc);

  attachExhaustCluster(
    group,
    [[-0.42, -0.02, 2.18], [0.0, 0.04, 2.22], [0.42, -0.02, 2.18]],
    0.15,
    mats,
    out.thrusterFlames
  );
  attachAeroWing(group, { y: 0.46, z: 2.02, span: 2.26 }, options.wingId || 'antimatter_halo', mats, out.drsFlaps);
  attachAxleWheels(
    group,
    [
      { x: -1.06, z: -1.38, radius: 0.39, width: 0.28, isSteerable: true },
      { x: 1.06, z: -1.38, radius: 0.39, width: 0.28, isSteerable: true },
      { x: -1.08, z: 1.38, radius: 0.41, width: 0.34, isSteerable: false },
      { x: 1.08, z: 1.38, radius: 0.41, width: 0.34, isSteerable: false }
    ],
    options.rimId || 'plasma_orbital',
    mats,
    out,
    options.simplified
  );
}

// ============================================================================
// PUBLIC FACTORY: CREATE COMPLETE CUSTOMIZED HYPERCAR ASSEMBLY
// ============================================================================
export function createHypercarMesh(shipIndex = 0, options = {}) {
  const safeIdx = Math.max(0, Math.min(CONFIG.SHIPS.length - 1, shipIndex));
  const shipDef = CONFIG.SHIPS[safeIdx];
  const group = new THREE.Group();
  const mats = createVehicleMaterialPack(shipDef, options);

  const out = {
    group,
    shipDef,
    materials: mats,
    wheels: [],
    frontPivots: [],
    drsFlaps: [],
    thrusterFlames: [],
    underglowMesh: null
  };

  // Underglow Neon Projection Strip beneath floorpan
  const underglowGeo = new THREE.PlaneGeometry(2.15, 4.1);
  underglowGeo.rotateX(-Math.PI / 2);
  const underglow = new THREE.Mesh(underglowGeo, mats.underglowMat);
  underglow.position.set(0, -0.34, 0);
  group.add(underglow);
  out.underglowMesh = underglow;

  const opts = {
    wingId: options.wingId || 'stock_gt',
    rimId: options.rimId || 'cyber_spoke',
    simplified: !!options.simplified
  };

  switch (safeIdx) {
    case 0:
      buildApexV12(group, mats, out, opts);
      break;
    case 1:
      buildViperStrada(group, mats, out, opts);
      break;
    case 2:
      buildTitanInterceptor(group, mats, out, opts);
      break;
    case 3:
      buildValkyrieZero(group, mats, out, opts);
      break;
    case 4:
      buildKitsuneDriftR(group, mats, out, opts);
      break;
    case 5:
      buildSpectrePhantom(group, mats, out, opts);
      break;
    case 6:
      buildJuggernaut6x6(group, mats, out, opts);
      break;
    case 7:
    default:
      buildSeraphimOmega(group, mats, out, opts);
      break;
  }

  // Draw-call budget: merge the static body parts per material (animated parts stay
  // separate and keep animating). Pass batch: false for the raw part hierarchy.
  if (options.batch !== false) {
    batchStaticMeshes(group, {
      keep: [...out.wheels, ...out.frontPivots, ...out.drsFlaps],
      exclude: [out.underglowMesh, ...out.thrusterFlames]
    });
  }

  return out;
}

/**
 * Free the GPU buffers and materials of a car from createHypercarMesh. Every car owns its
 * geometry and materials, so nothing shared is lost.
 * @param {ReturnType<typeof createHypercarMesh>} built
 */
export function disposeHypercar(built) {
  built.group.traverse((o) => {
    if (o.isMesh) o.geometry.dispose();
  });
  for (const mat of Object.values(built.materials)) {
    shaderRegistry.unregister(mat);
    mat.dispose();
  }
}

/**
 * Create a lightweight translucent Ghost Car hologram model using GhostCarShader.
 * Zero collision physics; purely visual Time Trial pacemaker.
 */
export function createGhostHypercarMesh(shipIndex = 0, colorHex = 0x00ffff) {
  const ghostMat = createGhostMaterial(colorHex);
  shaderRegistry.register(ghostMat);

  const built = createHypercarMesh(shipIndex, { simplified: true });
  built.group.traverse((child) => {
    if (child.isMesh) {
      if (child === built.underglowMesh) {
        child.visible = false;
      } else {
        child.material = ghostMat;
      }
    }
  });
  built.ghostMaterial = ghostMat;
  return built;
}

/**
 * Compute aggregate effective vehicle stats combining Ship + Aero Wing + Tech Upgrades.
 */
export function computeEffectiveShipStats(shipIndex, wingId = 'stock_gt', techLevels = {}) {
  const base = CONFIG.SHIPS[Math.max(0, Math.min(CONFIG.SHIPS.length - 1, shipIndex))];
  const wing = getWingSpec(wingId);
  const shieldCapBonus = ((techLevels.shields || 1) - 1) * 18;

  return {
    speed: Math.min(108, base.speed + (wing.statBonus?.speed || 0)),
    accel: base.accel,
    shield: base.shield + shieldCapBonus,
    agility: Math.min(106, base.agility + (wing.statBonus?.agility || 0)),
    driftBonus: base.driftBonus || 1.0,
    hitboxRadius: base.hitboxRadius
  };
}

