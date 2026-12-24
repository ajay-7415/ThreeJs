// @ts-check
/**
 * CYBERDRIVE 2099 — The city far below the road: one plane with streets, roofs, lamps and moving
 * traffic. It follows the camera, but the picture on it stands still in the world.
 */

import * as THREE from 'three';
import { atmosphere, ATMOSPHERE_GLSL, canvasTexture, sceneryRandom } from './atmosphere.js';

/** The road is this far above the ground (m) where the course is level. */
export const ROAD_ABOVE_GROUND = 32;
/** Side of the repeated piece of city (m). */
const TILE = 240;

/** Street lamps in red, neon in green, brightness of the roofs in blue. */
function createDistrictTexture() {
  const size = 512;
  const blocks = 4;
  const step = size / blocks;
  const street = 22;
  const texture = canvasTexture(size, size, (ctx) => {
    const rnd = sceneryRandom(451);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size, size);
    for (let by = 0; by < blocks; by++) {
      for (let bx = 0; bx < blocks; bx++) {
        const x0 = bx * step + street / 2;
        const y0 = by * step + street / 2;
        const side = step - street;
        for (let i = 0; i < 3; i++) {
          for (let k = 0; k < 3; k++) {
            const w = side / 3;
            ctx.fillStyle = `rgb(0,0,${Math.floor(30 + rnd() * 150)})`;
            ctx.fillRect(x0 + i * w + 1, y0 + k * w + 1, w - 2, w - 2);
            ctx.fillStyle = `rgb(0,0,${Math.floor(20 + rnd() * 80)})`;
            ctx.fillRect(x0 + i * w + 5 + rnd() * 8, y0 + k * w + 5 + rnd() * 8, 9, 9);
            if (rnd() < 0.3) {
              ctx.strokeStyle = `rgb(0,${Math.floor(120 + rnd() * 135)},60)`;
              ctx.lineWidth = 2;
              ctx.strokeRect(x0 + i * w + 3, y0 + k * w + 3, w - 6, w - 6);
            }
          }
        }
      }
    }
    ctx.globalCompositeOperation = 'lighter';
    /** @param {number} x @param {number} y @param {number} r @param {string} rgb @param {number} a */
    const glow = (x, y, r, rgb, a) => {
      for (const dx of [0, size]) {
        for (const dy of [0, size]) {
          const cx = x < r ? x + dx : x > size - r ? x - dx : x;
          const cy = y < r ? y + dy : y > size - r ? y - dy : y;
          if ((dx && cx === x) || (dy && cy === y)) continue;
          const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
          g.addColorStop(0, `rgba(${rgb},${a})`);
          g.addColorStop(1, `rgba(${rgb},0)`);
          ctx.fillStyle = g;
          ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        }
      }
    };
    for (let i = 0; i < blocks; i++) {
      for (let t = 8; t < size; t += 16) {
        glow(i * step, t, 13, '255,0,0', 0.75);
        glow(t, i * step, 13, '255,0,0', 0.75);
      }
      for (let k = 0; k < blocks; k++) glow(i * step, k * step, 30, '255,40,0', 0.7);
    }
    for (let i = 0; i < 26; i++) glow(rnd() * size, rnd() * size, 8 + rnd() * 16, '0,255,0', 0.7);
  });
  if (texture) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
  }
  return texture;
}

export function createLowerCity() {
  const material = new THREE.ShaderMaterial({
    uniforms: { ...atmosphere, uDistrict: { value: createDistrictTexture() } },
    vertexShader: /* glsl */`
      uniform float uGroundY;
      varying vec3 vWorld;
      void main() {
        vWorld = vec3(position.x + cameraPosition.x, uGroundY, position.z + cameraPosition.z);
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      ${ATMOSPHERE_GLSL}
      uniform vec3 uGround;
      uniform vec3 uWindowA;
      uniform vec3 uNeonA;
      uniform vec3 uNeonB;
      uniform float uTime;
      uniform sampler2D uDistrict;
      varying vec3 vWorld;

      /** Head lamps on one side of the street, tail lamps on the other. */
      vec3 traffic(float across, float along) {
        float lane = abs(across);
        float on = smoothstep(1.6, 0.8, abs(lane - 2.4));
        float way = sign(across);
        float flow = fract(along / 34.0 + way * uTime * 0.55);
        float flow2 = fract(along / 21.0 + way * uTime * 0.7);
        float car = smoothstep(0.86, 0.97, flow) + smoothstep(0.88, 0.98, flow2);
        return (way > 0.0 ? vec3(1.0, 0.92, 0.75) : vec3(1.0, 0.08, 0.05)) * on * car * 0.8;
      }

      void main() {
        vec3 view = vWorld - cameraPosition;
        float dist = length(view);
        vec3 d = view / dist;
        float haze = hazeAt(dist, vWorld.y);
        vec3 map = texture2D(uDistrict, vWorld.xz / ${TILE.toFixed(1)}).rgb;
        vec3 col = uGround * (0.35 + map.b * 1.3);
        col += uWindowA * map.r * 0.40;
        float pick = step(0.5, fract(sin(dot(floor(vWorld.xz / 60.0), vec2(12.99, 78.23))) * 437.5));
        col += mix(uNeonA, uNeonB, pick) * map.g * 0.5;
        vec2 f = (fract(vWorld.xz / 60.0 + 0.5) - 0.5) * 60.0;
        col += traffic(f.x, vWorld.z) + traffic(f.y, vWorld.x);
        vec3 mist = skyTone(vec3(d.x, 0.0, d.z));
        gl_FragColor = vec4(mix(col, mist, haze), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 90; // behind everything but the sky
  return mesh;
}
