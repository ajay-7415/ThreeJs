// @ts-check
/**
 * CYBERDRIVE 2099 — Sky, haze and city colours of the sector, shared by every material of the
 * world. Road, buildings, ground and sky read the same uniform objects, and everything far away
 * fades into exactly the sky that is behind it, so no building cuts a dark hole into the glow.
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';

/** @typedef {typeof CONFIG.PROGRESSION.SECTOR_PALETTES[number]['look']} SectorLook */

const COLORS = /** @type {const} */ ([
  'horizon', 'zenith', 'glow', 'sunTop', 'sunLow', 'city', 'windowA', 'windowB', 'neonA', 'neonB', 'ground'
]);

const color = () => ({ value: new THREE.Color() });

/** Uniforms by reference: a material that takes them follows every change of sector. */
export const atmosphere = {
  uHorizon: color(),
  uZenith: color(),
  uGlow: color(),
  uSunTop: color(),
  uSunLow: color(),
  uCity: color(),
  uWindowA: color(),
  uWindowB: color(),
  uNeonA: color(),
  uNeonB: color(),
  uGround: color(),
  /** height of the middle of the sun (sine), radius, falloff of its glow, dark bands */
  uSun: { value: new THREE.Vector4() },
  /** stars, clouds, aurora, bright rim around a dark sun */
  uSkyFx: { value: new THREE.Vector4() },
  /** 1 / distance (m) at which 63 % is haze */
  uHaze: { value: 1 / 330 },
  uGroundY: { value: -32 },
  uTime: { value: 0 },
  /** lightning, 0..1 */
  uFlash: { value: 0 }
};

/** @type {Record<string, THREE.Color>} */
const target = {};
for (const key of COLORS) target[key] = new THREE.Color();
const targetSun = new THREE.Vector4();
const targetFx = new THREE.Vector4();
let targetHaze = 1 / 330;

/** @type {Array<[THREE.Color, THREE.Color]>} */
const pairs = COLORS.map((key) => [
  /** @type {any} */ (atmosphere)[`u${key[0].toUpperCase()}${key.slice(1)}`].value, target[key]
]);

/** Head for the look of a sector. @param {SectorLook} look */
export function setAtmosphereTarget(look) {
  for (const key of COLORS) target[key].setHex(look[key]);
  targetSun.fromArray(look.sun);
  targetFx.fromArray(look.fx);
  targetHaze = 1 / look.hazeDistance;
}

/** Move towards the look set last. Allocation-free. @param {number} factor 0..1 */
export function lerpAtmosphereTo(factor) {
  for (let i = 0; i < pairs.length; i++) pairs[i][0].lerp(pairs[i][1], factor);
  atmosphere.uSun.value.lerp(targetSun, factor);
  atmosphere.uSkyFx.value.lerp(targetFx, factor);
  atmosphere.uHaze.value += (targetHaze - atmosphere.uHaze.value) * factor;
}

setAtmosphereTarget(CONFIG.PROGRESSION.SECTOR_PALETTES[0].look);
lerpAtmosphereTo(1);

/** The sun always stands in the direction the circuits run in (-z). */
export const ATMOSPHERE_GLSL = /* glsl */`
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  uniform vec3 uGlow;
  uniform vec3 uSunTop;
  uniform vec3 uSunLow;
  uniform vec4 uSun;
  uniform float uHaze;
  uniform float uGroundY;
  uniform float uFlash;

  /** Colour of the open sky in direction d, without sun disc, stars and clouds. */
  vec3 skyTone(vec3 d) {
    float up = max(d.y, 0.0);
    vec3 c = mix(uHorizon, uZenith, 1.0 - exp(-up * 7.0));
    vec2 p = vec2(d.x, up - uSun.x);
    float g = smoothstep(0.35, -0.55, d.z) / (1.0 + dot(p, p) * uSun.z);
    return c + uGlow * g * g + vec3(0.10, 0.14, 0.22) * uFlash;
  }

  vec3 sunColor(float height) {
    return mix(uSunLow, uSunTop, smoothstep(-0.9, 0.8, height));
  }

  /** Haze in front of a building; the sun shines through it, so it never has a hard corner cut off. */
  vec3 hazeTone(vec3 d, float haze) {
    vec2 p = vec2(d.x, d.y - uSun.x) / uSun.y;
    float disc = smoothstep(1.03, 0.97, length(p) + step(0.0, d.z) * 9.0);
    return mix(skyTone(d), sunColor(p.y), disc * smoothstep(0.45, 0.95, haze));
  }

  /** Share of haze between the camera and a point; it lies thicker in the streets. */
  float hazeAt(float dist, float y) {
    float x = dist * uHaze;
    return 1.0 - exp(-x * x * (1.0 + 2.5 * exp(-max(y - uGroundY, 0.0) * 0.05)));
  }
`;

/**
 * Replaces the fog of a built-in material with the haze of the city.
 * @param {THREE.Material} material
 * @param {string} name  tells materials with different shader changes apart
 * @param {number} share  less than 1 for things a driver has to see early
 */
export function useCityHaze(material, name = 'plain', share = 1) {
  material.customProgramCacheKey = () => `city-haze-${name}-${share}`;
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, atmosphere);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHazeAt;')
      .replace('#include <fog_vertex>', `
        vec4 hazePoint = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          hazePoint = instanceMatrix * hazePoint;
        #endif
        vHazeAt = (modelMatrix * hazePoint).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vHazeAt;\n${ATMOSPHERE_GLSL}`)
      .replace('#include <fog_fragment>', `
        vec3 toPoint = vHazeAt - cameraPosition;
        float hazeDist = length(toPoint);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, skyTone(toPoint / hazeDist), hazeAt(hazeDist, vHazeAt.y) * ${share.toFixed(2)});`);
  };
  return material;
}

/**
 * A canvas texture, or null where nothing can be drawn (tests).
 * @param {number} width
 * @param {number} height
 * @param {(ctx: CanvasRenderingContext2D) => void} draw
 */
export function canvasTexture(width, height, draw) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  draw(ctx);
  return new THREE.CanvasTexture(canvas);
}

/** Repeatable random numbers for the scenery, apart from those of the race. @param {number} seed */
export function sceneryRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
