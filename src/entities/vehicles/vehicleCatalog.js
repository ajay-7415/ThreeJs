/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — 8-Hypercar Procedural 3D Vehicle Factory & Garage Customizer
 * GEMINI.md §1.2, §3.1 & §3.2 Standard:
 * - Zero external `.glb`/`.gltf` dependencies; 100% deterministic procedural Three.js geometry
 * - 8 Distinct Playable Hypercars + 5 Modular Rim Styles + 6 Active DRS Rear Wings + 8 Liveries
 * - Curved bodies from carBodies.js, all solid parts drawn with the one material of carSurface.js,
 *   and a translucent Ghost Car hologram builder
 */

import * as THREE from 'three';
import { CONFIG } from '../../config/constants.js';
import { createGhostMaterial, createExhaustFlameMaterial, shaderRegistry } from '../../graphics/shaders/shaderLibrary.js';
import { batchStaticMeshes } from '../../graphics/meshBatcher.js';
import { blade } from './bodyLoft.js';
import { CAR_BODIES, DETAIL, buildBody, joinGeometries, wheelHeight } from './carBodies.js';
import { GROUND_ORDER, SURF, createCarSurfaceMaterial, createGroundGlowGeometry, createGroundGlowMaterial, finishSurfaces, paintGeometry, surfaceLabel } from './carSurface.js';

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
// WHAT THE PARTS OF A CAR ARE MADE OF
// ============================================================================
/** Lacquer looks deep when most of its brightness comes from what it mirrors, so its own colour is dark. */
const PAINT_DEPTH = 0.4;
/** Any brighter, and tone mapping turns the red into salmon. */
const BRAKE_RED = new THREE.Color(1.1, 0, 0.05);

function createVehicleMaterialPack(shipDef, options = {}) {
  const livery = getLiverySpec(options.liveryId || 'factory');
  const neonColor = new THREE.Color(options.neonHex || shipDef.accentColor);
  // Rivals wear their team's colour, so they can be told apart
  const factoryColor = options.simplified && options.neonHex ? options.neonHex : shipDef.primaryColor;
  const primaryColor = livery.primaryOverride !== null ? livery.primaryOverride : factoryColor;
  const stripeColor = livery.id === 'factory' ? shipDef.accentColor : livery.stripeColor;
  let finish = SURF.paint;
  if (livery.id === 'carbon_stealth') finish = [0.3, 0.3, 0, 0];
  if (livery.id === 'omega_chrome') finish = [1, 1, 0, 0];

  const neonMat = surfaceLabel(neonColor, SURF.neon);
  const flameMat = createExhaustFlameMaterial(neonColor.getHex(), 0xffffff);
  shaderRegistry.register(flameMat);

  return {
    // Labels: finishSurfaces() turns them into vertex data
    paintMat: surfaceLabel(new THREE.Color(primaryColor).multiplyScalar(PAINT_DEPTH), finish),
    secondaryPaintMat: surfaceLabel(new THREE.Color(stripeColor).multiplyScalar(PAINT_DEPTH), SURF.paint),
    glassMat: surfaceLabel(0x03050a, SURF.glass),
    carbonMat: surfaceLabel(0x0d1119, SURF.carbon),
    titaniumMat: surfaceLabel(0x5b6b80, SURF.metal),
    tireMat: surfaceLabel(0x07080b, SURF.rubber),
    headlightMat: surfaceLabel(0xe8fbff, SURF.lamp),
    brakeLightMat: surfaceLabel(BRAKE_RED, SURF.brake),
    neonMat,
    dimNeonMat: surfaceLabel(neonMat.color, SURF.dimNeon),
    // Drawn
    surfaceMat: createCarSurfaceMaterial(neonMat.color),
    underglowMat: createGroundGlowMaterial(neonColor),
    flameMat
  };
}

/** Which label a surface of buildBody() gets. */
const LABEL_OF = {
  paint: 'paintMat',
  second: 'secondaryPaintMat',
  glass: 'glassMat',
  carbon: 'carbonMat',
  metal: 'titaniumMat',
  neon: 'neonMat',
  dimNeon: 'dimNeonMat',
  lamp: 'headlightMat',
  brake: 'brakeLightMat'
};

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

  const segs = simplified ? 12 : 24;

  // 1. Tyre with rounded shoulders
  const half = width / 2;
  const profile = [[0.68, -0.98], [0.86, -1], [0.965, -0.86], [1, -0.55], [1, 0.55], [0.965, 0.86], [0.86, 1], [0.68, 0.98]];
  const tireGeo = new THREE.LatheGeometry(profile.map(([r, x]) => new THREE.Vector2(r * radius, x * half)), segs);
  tireGeo.rotateZ(Math.PI / 2);
  spinGroup.add(new THREE.Mesh(tireGeo, mats.tireMat));

  // 2. Dark dish behind the spokes, polished lip and a thin neon line
  const dishGeo = new THREE.CylinderGeometry(radius * 0.7, radius * 0.7, width * 0.86, segs).rotateZ(Math.PI / 2);
  spinGroup.add(new THREE.Mesh(dishGeo, mats.carbonMat));
  for (const side of [-1, 1]) {
    const lip = new THREE.RingGeometry(radius * 0.63, radius * 0.72, segs).rotateY(side * Math.PI / 2);
    const lipMesh = new THREE.Mesh(lip, mats.titaniumMat);
    lipMesh.position.x = side * width * 0.5;
    const line = new THREE.RingGeometry(radius * 0.72, radius * 0.76, segs).rotateY(side * Math.PI / 2);
    const lineMesh = new THREE.Mesh(line, mats.neonMat);
    lineMesh.position.x = side * width * 0.503;
    spinGroup.add(lipMesh, lineMesh);
  }

  if (!simplified) {
    const caliperGeo = new THREE.BoxGeometry(width * 0.9, radius * 0.45, radius * 0.22);
    const caliper = new THREE.Mesh(caliperGeo, mats.secondaryPaintMat);
    caliper.position.set(0, radius * 0.28, radius * 0.34);
    wheelGroup.add(caliper); // Stationary caliper
  }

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
      const sp = new THREE.Mesh(spokeGeo, i % 2 === 0 ? mats.titaniumMat : mats.secondaryPaintMat);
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
      pivot.position.set(cfg.x, wheelHeight(cfg), cfg.z);
      if (cfg.camber) {
        wheelGroup.rotation.z = cfg.x < 0 ? cfg.camber : -cfg.camber;
      }
      pivot.add(wheelGroup);
      group.add(pivot);
      registryOut.frontPivots.push(pivot);
    } else {
      wheelGroup.position.set(cfg.x, wheelHeight(cfg), cfg.z);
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

  const wSpan = mount.span;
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
    const lowerDeck = new THREE.Mesh(blade(wSpan * 1.04, 0.38, 0.05, { droop: 0.05 }), mats.carbonMat);
    lowerDeck.position.set(0, 0.16, 0.02);
    wingRoot.add(lowerDeck);

    const upperFlap = new THREE.Mesh(blade(wSpan * 1.02, 0.22, 0.045, { droop: 0.05 }), mats.paintMat);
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

    const mainBlade = new THREE.Mesh(blade(wSpan * 0.96, 0.32, 0.055), mats.paintMat);
    drsPivot.add(mainBlade);
  } else if (wingId === 'bosozoku_high') {
    const pylonGeo = new THREE.BoxGeometry(0.08, 0.56, 0.28);
    for (const sx of [-0.74, 0.74]) {
      const py = new THREE.Mesh(pylonGeo, mats.carbonMat);
      py.position.set(sx, 0.18, 0.08);
      py.rotation.x = 0.24;
      wingRoot.add(py);
    }
    const plank = new THREE.Mesh(blade(wSpan * 1.18, 0.42, 0.07), mats.paintMat);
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
    const wingBlade = new THREE.Mesh(blade(wSpan, 0.27, 0.05, { droop: 0.07, sweep: 0.1 }), mats.carbonMat);
    const lip = new THREE.Mesh(blade(wSpan * 0.98, 0.05, 0.03, { droop: 0.07, sweep: 0.1 }).translate(0, 0.02, 0.14), mats.paintMat);
    drsPivot.add(wingBlade, lip);

    const endPlateGeo = new THREE.BoxGeometry(0.03, 0.15, 0.36);
    for (const sx of [-wSpan * 0.5, wSpan * 0.5]) {
      const ep = new THREE.Mesh(endPlateGeo, mats.secondaryPaintMat);
      ep.position.set(sx, -0.09, 0.1);
      drsPivot.add(ep);
    }
  }
}

// ============================================================================
// EXHAUST TIPS + ANIMATED FLAME CONES
// ============================================================================
const FLAME_LENGTH = 0.85;

/** All flames are one mesh with its origin at the tips: scaling it along z makes them longer. */
function attachExhausts(group, spec, mats, thrusterFlamesOut) {
  const tail = spec.length[1];
  const flames = [];
  for (const { x, y, r } of spec.exhausts) {
    for (const side of x > 0 ? [-1, 1] : [0]) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.08, 0.3, 14, 1, true).rotateX(Math.PI / 2), mats.titaniumMat);
      pipe.position.set(side * x, y, tail - 0.02);
      const lip = new THREE.Mesh(new THREE.RingGeometry(r * 0.78, r, 14), mats.titaniumMat);
      lip.position.set(side * x, y, tail + 0.13);
      const glow = new THREE.Mesh(new THREE.CircleGeometry(r * 0.8, 14), mats.dimNeonMat);
      glow.position.set(side * x, y, tail + 0.1);
      group.add(pipe, lip, glow);
      flames.push(new THREE.ConeGeometry(r * 0.8, FLAME_LENGTH, 12, 1, true).rotateX(Math.PI / 2).translate(side * x, y, FLAME_LENGTH / 2));
    }
  }
  const flame = new THREE.Mesh(joinGeometries(flames), mats.flameMat);
  flame.position.z = tail + 0.12;
  group.add(flame);
  thrusterFlamesOut.push(flame);
}

// ============================================================================
// PARTS ONLY ONE CAR HAS (VEHICLES 0..7)
// ============================================================================
const EXTRAS = [
  null,
  (mesh, mats) => { // Viper: halo over the driver, shark fin
    mesh(new THREE.TorusGeometry(0.34, 0.032, 6, 18, Math.PI).rotateX(-Math.PI * 0.42), mats.titaniumMat, 0, 0.5, 0.0);
    mesh(finGeometry(1.1, 0.34), mats.secondaryPaintMat, 0, 0.36, 0.95);
  },
  (mesh, mats) => { // Titan: supercharger through the bonnet, ram bar
    mesh(new THREE.BoxGeometry(0.62, 0.2, 0.86), mats.carbonMat, 0, 0.46, -1.2);
    mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.6, 12).rotateZ(Math.PI / 2), mats.titaniumMat, 0, 0.56, -1.4);
    mesh(new THREE.BoxGeometry(0.5, 0.05, 0.05), mats.neonMat, 0, 0.5, -1.64);
    mesh(new THREE.CylinderGeometry(0.055, 0.055, 1.9, 8).rotateZ(Math.PI / 2), mats.titaniumMat, 0, 0.02, -2.4);
  },
  (mesh, mats) => { // Valkyrie: dorsal fin
    mesh(finGeometry(1.5, 0.4), mats.secondaryPaintMat, 0, 0.42, 1.3);
  },
  (mesh, mats) => { // Kitsune: twin upswept pipes
    for (const x of [-0.6, -0.44]) {
      mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.9, 10).rotateX(0.85), mats.titaniumMat, x, 0.26, 2.2);
    }
  },
  (mesh, mats) => { // Spectre: canted tail fins
    for (const side of [-1, 1]) {
      mesh(finGeometry(0.8, 0.34).rotateZ(-side * 0.5), mats.carbonMat, side * 0.72, 0.36, 1.7);
    }
  },
  (mesh, mats) => { // Juggernaut: plough, roof lamps, twin cannons
    mesh(new THREE.BoxGeometry(2.3, 0.36, 0.2).rotateX(0.3), mats.titaniumMat, 0, 0.0, -2.56);
    mesh(new THREE.BoxGeometry(2.1, 0.05, 0.05), mats.neonMat, 0, 0.12, -2.68);
    mesh(new THREE.BoxGeometry(1.4, 0.07, 0.1), mats.headlightMat, 0, 1.0, -0.62);
    mesh(new THREE.CylinderGeometry(0.36, 0.46, 0.2, 10), mats.titaniumMat, 0, 1.06, 0.4);
    for (const x of [-0.16, 0.16]) mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.3, 8).rotateX(Math.PI / 2), mats.titaniumMat, x, 1.13, -0.1);
  },
  (mesh, mats) => { // Seraphim: reactor behind the cabin, floating side blades
    mesh(new THREE.IcosahedronGeometry(0.2, 1), mats.neonMat, 0, 0.36, 1.22);
    mesh(new THREE.TorusGeometry(0.31, 0.03, 8, 22).rotateX(Math.PI / 2.6), mats.titaniumMat, 0, 0.36, 1.22);
    for (const side of [-1, 1]) mesh(new THREE.BoxGeometry(0.04, 0.1, 1.5), mats.carbonMat, side * 1.02, -0.08, 0.0);
  }
];

/** Upright fin, low at the front. @param {number} length @param {number} height */
function finGeometry(length, height) {
  const shape = new THREE.Shape([
    new THREE.Vector2(length / 2, 0),
    new THREE.Vector2(-length * 0.28, height),
    new THREE.Vector2(-length / 2, height * 0.94),
    new THREE.Vector2(-length * 0.42, 0)
  ]);
  return new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-0.0175, 0, 0);
}

function assembleCar(shipIndex, mats, out, options) {
  const { group } = out;
  const spec = CAR_BODIES[shipIndex];
  for (const [surface, geometry] of buildBody(spec, options.simplified ? DETAIL.rival : DETAIL.hero)) {
    group.add(new THREE.Mesh(geometry, mats[LABEL_OF[surface]]));
  }
  EXTRAS[shipIndex]?.((geometry, material, x, y, z) => {
    group.add(new THREE.Mesh(geometry.translate(x, y, z), material));
  }, mats);
  attachExhausts(group, spec, mats, out.thrusterFlames);
  attachAeroWing(group, spec.wing, options.wingId, mats, out.drsFlaps);
  const wheels = [];
  for (const side of [-1, 1]) {
    wheels.push({ ...spec.front, x: side * spec.front.x, isSteerable: true });
    for (const z of [spec.rear.z, ...(spec.axles || [])]) wheels.push({ ...spec.rear, x: side * spec.rear.x, z });
  }
  attachAxleWheels(group, wheels, options.rimId, mats, out, options.simplified);
}

/**
 * The whole car in one coarse geometry, for when it is far away.
 * @param {number} shipIndex
 * @param {ReturnType<typeof createVehicleMaterialPack>} mats
 */
function buildDistantGeometry(shipIndex, mats) {
  const spec = CAR_BODIES[shipIndex];
  const pieces = [];
  const add = (geometry, label) => {
    // One material serves every distant car, so the neon colour goes into the vertices as well
    const finish = label.userData.surf;
    const surf = finish[3] > 0 ? [0, 0, finish[3], 0] : finish;
    pieces.push(paintGeometry(geometry.index ? geometry.toNonIndexed() : geometry, label.color, surf));
  };
  for (const [surface, geometry] of buildBody(spec, DETAIL.distant)) add(geometry, mats[LABEL_OF[surface]]);
  add(new THREE.BoxGeometry(spec.wing.span, 0.05, 0.27).translate(0, spec.wing.y + 0.24, spec.wing.z + 0.1), mats.carbonMat);
  for (const wheel of [spec.front, spec.rear]) {
    for (const side of [-1, 1]) {
      add(new THREE.CylinderGeometry(wheel.radius, wheel.radius, wheel.width, 8).rotateZ(Math.PI / 2)
        .translate(side * wheel.x, wheelHeight(wheel), wheel.z), mats.tireMat);
    }
  }
  return joinGeometries(pieces);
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

  // Contact shadow, neon and tail lights on the road below
  const underglow = new THREE.Mesh(createGroundGlowGeometry(), mats.underglowMat);
  underglow.renderOrder = GROUND_ORDER;
  group.add(underglow);
  out.underglowMesh = underglow;

  assembleCar(safeIdx, mats, out, {
    wingId: options.wingId || 'stock_gt',
    rimId: options.rimId || 'cyber_spoke',
    simplified: !!options.simplified
  });
  finishSurfaces(group, mats.surfaceMat);
  group.userData.buildDistant = () => buildDistantGeometry(safeIdx, mats);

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

