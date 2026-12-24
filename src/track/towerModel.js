// @ts-check
/**
 * CYBERDRIVE 2099 — One building model for the whole city, and its material.
 *
 * The model is a stack: three blocks, a roof house and a mast. The vertex shader sets how
 * high and wide each part is from per-instance numbers, so a single draw call gives slabs,
 * stepped towers and spires. Windows come from one picture measured in metres, so they have the
 * same size on every building.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { atmosphere, ATMOSPHERE_GLSL, canvasTexture, sceneryRandom } from './atmosphere.js';

const PARTS = 5;
/** Size of one window with its frame (m). */
const BAY = [2.4, 3.2];
const BAYS = 32;

/** Origin at the foot; `aPart` tells the shader which part of the stack a vertex belongs to. */
export function createTowerGeometry() {
  const parts = [];
  for (let k = 0; k < PARTS; k++) {
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    // the bottom face (fourth of six) is never seen
    const index = Array.from(/** @type {THREE.BufferAttribute} */ (box.index).array).filter((_, i) => i < 18 || i >= 24);
    box.setIndex(index);
    box.deleteAttribute('uv');
    box.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(24).fill(k), 1));
    parts.push(box);
  }
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/** Windows lit in the first colour (red) or the second (green), panes in the dark (blue). */
function createWindowTexture() {
  const px = 16;
  const size = BAYS * px;
  const texture = canvasTexture(size, size, (ctx) => {
    const rnd = sceneryRandom(1982);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < BAYS; y++) {
      // offices light whole floors, flats single rooms
      const office = rnd() < 0.3;
      const busy = office ? 0.55 + rnd() * 0.4 : 0.10 + rnd() * 0.22;
      const cool = rnd() < 0.25;
      let lit = false;
      let level = 0;
      for (let x = 0; x < BAYS; x++) {
        if (rnd() < 0.45 || x === 0) {
          lit = rnd() < busy;
          level = 0.35 + rnd() * 0.65;
        }
        const pane = Math.floor(70 + rnd() * 90);
        const v = lit ? Math.floor(255 * level) : 0;
        ctx.fillStyle = cool ? `rgb(0,${v},${pane})` : `rgb(${v},0,${pane})`;
        ctx.fillRect(x * px + 2, y * px + 4, px - 4, px - 7);
      }
    }
  });
  if (texture) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
  }
  return texture;
}

/**
 * Instance attributes: `aShape` = [top of the first block, top of the second, how much each step
 * narrows, random number], heights as shares of the whole; `aTrim` = [mast height (m), lit corners,
 * lit crowns, neon colour 0..1].
 */
export function createTowerMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...atmosphere, uWindows: { value: createWindowTexture() } },
    vertexShader: /* glsl */`
      attribute float aPart;
      attribute vec4 aShape;
      attribute vec4 aTrim;
      varying vec3 vWorld;
      varying vec3 vN;
      varying vec4 vFace;
      varying vec4 vLook;

      void main() {
        vec3 size = vec3(length(instanceMatrix[0].xyz), instanceMatrix[1].y, length(instanceMatrix[2].xyz));
        float from = aPart < 0.5 ? 0.0 : aPart < 1.5 ? aShape.x : aPart < 2.5 ? aShape.y : 1.0;
        float to = aPart < 0.5 ? aShape.x : aPart < 1.5 ? aShape.y : aPart < 2.5 ? 1.0 : 1.0 + (aPart < 3.5 ? 4.0 : aTrim.x) / size.y;
        vec2 wide = vec2(aPart < 0.5 ? 1.0 : aPart < 1.5 ? aShape.z : aShape.z * aShape.z);
        if (aPart > 2.5) wide *= 0.5;
        if (aPart > 3.5) wide = 0.7 / size.xz;
        vec3 p = vec3(position.x * wide.x, mix(from, to, position.y), position.z * wide.y);

        vec4 world = modelMatrix * instanceMatrix * vec4(p, 1.0);
        // far buildings grow out of the haze instead of popping up
        float base = instanceMatrix[3].y;
        float away = distance(cameraPosition.xz, instanceMatrix[3].xz);
        world.y = mix(base, world.y, smoothstep(660.0, 520.0, away));
        vWorld = world.xyz;
        vN = normalize(mat3(instanceMatrix) * normal);

        vec3 m = p * size;
        vec2 wall = abs(normal.x) > 0.5 ? vec2(m.z, size.z * wide.y * 0.5) : vec2(m.x, size.x * wide.x * 0.5);
        // across, up, half width, top of this part; roofs: x, z and both half sizes
        vFace = normal.y > 0.5 ? vec4(m.x, m.z, size.xz * wide * 0.5) : vec4(wall.x, m.y, wall.y, to * size.y);
        vLook = vec4(aTrim.yzw, aPart > 3.5 ? -1.0 : aShape.w);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */`
      ${ATMOSPHERE_GLSL}
      uniform vec3 uCity;
      uniform vec3 uWindowA;
      uniform vec3 uWindowB;
      uniform vec3 uNeonA;
      uniform vec3 uNeonB;
      uniform sampler2D uWindows;
      varying vec3 vWorld;
      varying vec3 vN;
      varying vec4 vFace;
      varying vec4 vLook;

      /** A line of light of a given width that stays a soft pixel wide when far away. */
      float strip(float at, float width) {
        float px = max(fwidth(at), 0.0001);
        float w = max(width, px);
        return smoothstep(w, w * 0.35, at) * width / w;
      }

      void main() {
        vec3 view = vWorld - cameraPosition;
        float dist = length(view);
        vec3 d = view / dist;
        vec3 n = normalize(vN);
        vec3 neon = vLook.z < 0.42 ? uNeonA : vLook.z < 0.84 ? uNeonB : uWindowA;
        vec3 col;

        if (vLook.w < 0.0) {
          // mast with a lamp at its top
          col = uCity * 0.4 + vec3(1.6, 0.12, 0.10) * step(vFace.w - 1.2, vFace.y);
        } else if (n.y > 0.5) {
          vec2 rim = vFace.zw - abs(vFace.xy);
          col = uCity * 0.65 + uHorizon * 0.10;
          col += neon * vLook.y * (strip(min(rim.x, rim.y), 0.5) * 1.2 + 0.05);
        } else {
          vec2 bay = vec2(vFace.x / ${BAY[0].toFixed(1)}, vFace.y / ${BAY[1].toFixed(1)}) + floor(vLook.w * vec2(29.0, 23.0));
          vec3 map = texture2D(uWindows, bay / ${BAYS.toFixed(1)}).rgb;

          // walls take the colour of the sky they face, glass mirrors it at flat angles
          vec3 bounce = reflect(d, n);
          float flat_ = 1.0 - abs(dot(d, n));
          float mirror = 0.10 + 0.90 * flat_ * flat_ * flat_;
          col = uCity * (0.55 + 0.45 * fract(vLook.w * 7.0)) * (0.6 + 0.4 * map.b);
          col += skyTone(bounce) * mirror * (0.08 + map.b * 0.5);

          vec3 lampA = mix(uWindowA, uWindowB, step(0.72, fract(vLook.w * 13.0)));
          col += (lampA * map.r + uWindowB * map.g * 0.7) * 0.62;

          // light of the streets climbs up the walls
          float height = max(vWorld.y - uGroundY, 0.0);
          col += (uWindowA * 0.10 + uNeonB * 0.06) * exp(-height * 0.075);

          col += neon * 1.25 * vLook.x * strip(vFace.z - abs(vFace.x), 0.3);
          col += neon * 1.25 * vLook.y * strip(abs(vFace.w - 1.2 - vFace.y), 0.32);
        }
        float haze = hazeAt(dist, vWorld.y);
        gl_FragColor = vec4(mix(col, hazeTone(d, haze), haze), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}
