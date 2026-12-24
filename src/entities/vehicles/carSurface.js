// @ts-check
/**
 * CYBERDRIVE 2099 — One cheap material for everything solid on a car.
 *
 * What a part is made of (lacquer, glass, carbon, rubber, a lamp) is stored in its vertices, so
 * a whole body is a single draw call. The neon city mirrored in the paint is a formula, not a
 * texture: no environment map, no scene lights. Works for instanced traffic too.
 */

import * as THREE from 'three';

/**
 * Vertex attribute `surf`:
 *  x  clear lacquer: strength of the mirror image on top (0..1)
 *  y  metal: strength of the mirror image tinted by the colour (0..1)
 *  z  own light: brightness of the colour as a lamp; negative for brake lights
 *  w  neon: brightness in the car's neon colour
 * @typedef {[number, number, number, number]} Surf
 */

/** @type {Record<string, Surf>} */
export const SURF = {
  paint: [1, 0.55, 0, 0],
  glass: [1, 0, 0, 0],
  carbon: [0.32, 0.15, 0, 0],
  metal: [0.25, 1, 0, 0],
  armour: [0.8, 1, 0, 0],
  rubber: [0.05, 0, 0, 0],
  lamp: [0, 0, 0.9, 0],
  brake: [0, 0, -1, 0],
  neon: [0, 0, 0, 0.85],
  dimNeon: [0, 0, 0, 0.4]
};

/** Shared by all cars: how far the lights overhead have moved along the bodies. */
export const travelUniform = { value: 0 };

export const CarSurfaceShader = {
  vertexShader: `
    attribute vec4 surf;
    attribute vec3 color;
    varying vec4 vSurf;
    varying vec3 vColor;
    varying vec3 vNormalW;
    varying vec3 vWorld;
    varying float vDepth;
    void main() {
      vSurf = surf;
      vColor = color;
      vec4 p = vec4(position, 1.0);
      vec3 n = normal;
      #ifdef USE_INSTANCING
        p = instanceMatrix * p;
        n = mat3(instanceMatrix) * n;
      #endif
      vec4 world = modelMatrix * p;
      vWorld = world.xyz;
      vNormalW = mat3(modelMatrix) * n;
      vec4 mv = viewMatrix * world;
      vDepth = -mv.z;
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: `
    uniform vec3 uNeon;
    uniform float uBrake;
    uniform float uFlash;
    uniform float uTravel;
    uniform vec3 fogColor;
    uniform float fogDensity;
    varying vec4 vSurf;
    varying vec3 vColor;
    varying vec3 vNormalW;
    varying vec3 vWorld;
    varying float vDepth;

    // The city as a car sees it: dark sky, a glowing skyline, wet road, light strips overhead
    vec3 city(vec3 r) {
      vec3 skyline = mix(vec3(0.02, 0.62, 0.85), vec3(0.85, 0.10, 0.62), smoothstep(-0.7, 0.7, r.x));
      float up = r.y;
      vec3 c = mix(skyline * 0.42, vec3(0.015, 0.03, 0.085), smoothstep(0.0, 0.5, up));
      c += skyline * exp(-pow((up - 0.09) * 9.0, 2.0)) * 0.85;
      c *= smoothstep(-0.22, 0.03, up);
      vec2 p = r.xz / max(up, 0.12);
      float strip = smoothstep(0.13, 0.05, abs(fract(p.y * 0.2 + uTravel) - 0.5)) * smoothstep(1.9, 0.9, abs(p.x)) * smoothstep(0.12, 0.3, up);
      return c + vec3(0.62, 0.78, 1.0) * strip * 0.75;
    }

    void main() {
      vec3 n = normalize(vNormalW);
      vec3 v = normalize(cameraPosition - vWorld);
      float facing = max(dot(n, v), 0.0);
      vec3 mirror = city(reflect(-v, n));
      float fresnel = pow(1.0 - facing, 4.0);

      vec3 sun = vec3(0.27, 0.83, 0.49);
      // Lacquer is deep: dark where it turns away, its colour mostly comes from what it mirrors
      float light = 0.06 + 0.17 * max(n.y * 0.6 + 0.4, 0.0) + 0.40 * pow(max(dot(n, sun), 0.0), 2.0);
      vec3 c = vColor * light * (0.45 + 0.55 * facing);
      c += vColor * (0.55 * pow(1.0 - facing, 1.6) + mirror * 2.2) * vSurf.y; // metallic sheen towards the edges
      c += mirror * vSurf.x * (0.12 + 1.0 * fresnel);
      c += vec3(0.8, 0.92, 1.0) * pow(max(dot(n, normalize(sun + v)), 0.0), 70.0) * vSurf.x * 0.5;
      c = mix(c, vec3(1.0), uFlash * (0.25 + 0.6 * fresnel) * step(vSurf.x, 1.0) * step(0.01, vSurf.x));
      c = min(c, vec3(0.7)); // under the bloom threshold: only lamps may glow

      vec3 lamp = vColor * max(vSurf.z, -vSurf.z * uBrake) + uNeon * vSurf.w;
      float f = fogDensity * vDepth;
      // lamps cut through the haze, so the cars ahead can be made out early
      gl_FragColor = vec4(mix(fogColor, c, exp(-f * f)) + lamp * exp(-f * f * 0.3), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `
};

/**
 * @param {THREE.Color} [neon]  kept by reference: changing it recolours the car
 * @returns {THREE.ShaderMaterial}
 */
export function createCarSurfaceMaterial(neon = new THREE.Color(0x00ffff)) {
  return new THREE.ShaderMaterial({
    name: 'car-surface',
    uniforms: {
      uNeon: { value: neon },
      uBrake: { value: 1 },
      uFlash: { value: 0 },
      uTravel: travelUniform,
      fogColor: { value: new THREE.Color() },
      fogDensity: { value: 0 },
      fogNear: { value: 1 },
      fogFar: { value: 2000 }
    },
    vertexShader: CarSurfaceShader.vertexShader,
    fragmentShader: CarSurfaceShader.fragmentShader,
    fog: true
  });
}

/** The light on the road is drawn after the road, and the cars after the light. */
export const GROUND_ORDER = 1;
export const CAR_ORDER = 2;

/** Place of the light on the road, in the car's own space. */
const GROUND = { width: 5.4, front: -3.4, back: 6.2, y: -0.4 };

export function createGroundGlowGeometry() {
  const { width, front, back, y } = GROUND;
  return new THREE.PlaneGeometry(width, back - front).rotateX(-Math.PI / 2).translate(0, y, (front + back) / 2);
}

/**
 * Contact shadow, neon light and the reflection of the tail lights on the road, in one quad.
 * @param {THREE.Color} neon  kept by reference
 */
export function createGroundGlowMaterial(neon) {
  const material = new THREE.ShaderMaterial({
    name: 'ground-glow',
    uniforms: {
      uColor: { value: neon },
      uBrake: { value: 1 },
      uStrength: { value: 1 },
      fogColor: { value: new THREE.Color() },
      fogDensity: { value: 0 },
      fogNear: { value: 1 },
      fogFar: { value: 2000 }
    },
    vertexShader: `
      varying vec2 vGround;
      varying float vDepth;
      void main() {
        vGround = position.xz;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
        // Depth of a point a little nearer: where the road bends, it must not cut through the light
        vec4 near = projectionMatrix * vec4(mv.xyz * (1.0 - 0.2 / max(vDepth, 0.5)), 1.0);
        gl_Position.z = near.z / near.w * gl_Position.w;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uBrake;
      uniform float uStrength;
      uniform float fogDensity;
      varying vec2 vGround;
      varying float vDepth;
      void main() {
        vec2 q = abs(vGround) - vec2(0.72, 1.85);
        float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.22;
        float shadow = 1.0 - smoothstep(-0.3, 0.42, d);
        float edge = smoothstep(2.7, 1.9, abs(vGround.x)) * smoothstep(-3.4, -2.8, vGround.y);
        float neon = exp(-max(d, 0.0) * 2.4) * edge * smoothstep(3.6, 1.6, vGround.y);
        float behind = max(vGround.y - 2.0, 0.0);
        float tail = smoothstep(0.0, 0.7, behind) * exp(-behind * 0.75) * smoothstep(4.2, 3.0, behind) * smoothstep(1.35, 0.55, abs(vGround.x));
        float haze = exp(-pow(fogDensity * vDepth, 2.0)) * uStrength;
        vec3 light = uColor * neon * 0.26 + vec3(1.0, 0.0, 0.05) * tail * 0.2 * uBrake;
        gl_FragColor = vec4(light * haze, shadow * 0.88 * haze);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    fog: true,
    depthWrite: false,
    // Light adds, shadow covers. Not marked transparent: it is drawn between the road and the cars.
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor
  });
  return Object.assign(material, { color: neon });
}

/**
 * What a part is made of. It is only a label with a colour: `finishSurfaces` moves both into the
 * vertices, so these materials never reach the GPU.
 * @param {THREE.ColorRepresentation} color
 * @param {Surf} surf
 */
export function surfaceLabel(color, surf) {
  const label = new THREE.MeshBasicMaterial({ color });
  label.userData.surf = surf;
  return label;
}

/**
 * Write a colour and a finish into every vertex, and drop what the shader does not read.
 * @param {THREE.BufferGeometry} geometry
 * @param {THREE.Color} color
 * @param {Surf} surf
 */
export function paintGeometry(geometry, color, surf) {
  const n = geometry.attributes.position.count;
  const colors = new Float32Array(n * 3);
  const surfs = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    color.toArray(colors, i * 3);
    surfs.set(surf, i * 4);
  }
  geometry.deleteAttribute('uv');
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('surf', new THREE.BufferAttribute(surfs, 4));
  return geometry;
}

/**
 * Replace every labelled part under `root` by one that `material` can draw.
 * @param {THREE.Object3D} root
 * @param {THREE.Material} material
 */
export function finishSurfaces(root, material) {
  /** @type {Map<string, THREE.BufferGeometry>} */
  const done = new Map();
  /** @type {Set<THREE.BufferGeometry>} */
  const originals = new Set();
  root.traverse((object) => {
    const mesh = /** @type {THREE.Mesh} */ (object);
    const label = /** @type {any} */ (mesh.material);
    if (!mesh.isMesh || !label.userData.surf) return;
    const key = `${mesh.geometry.uuid}|${label.uuid}`;
    let geometry = done.get(key);
    if (!geometry) {
      geometry = paintGeometry(mesh.geometry.clone(), label.color, label.userData.surf);
      done.set(key, geometry);
    }
    originals.add(mesh.geometry);
    mesh.geometry = geometry;
    mesh.material = material;
    mesh.renderOrder = CAR_ORDER;
  });
  for (const geometry of originals) geometry.dispose();
}
