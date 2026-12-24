// @ts-check
/**
 * CYBERDRIVE 2099 — The sky: one triangle over the whole screen, drawn after everything solid,
 * so only pixels that show sky cost anything. Gradient, sun, stars, clouds and two rows of
 * far-away skyline come from one shader; nothing here moves with the car.
 */

import * as THREE from 'three';
import { atmosphere, ATMOSPHERE_GLSL, canvasTexture, sceneryRandom } from './atmosphere.js';

/** Sine of the height the skyline picture reaches up to. */
const SKYLINE_TOP = 0.2;

/** Two rows of towers: far in red, near in green, lit windows in blue. */
function createSkylineTexture() {
  const W = 2048;
  const H = 128;
  const texture = canvasTexture(W, H, (ctx) => {
    const rnd = sceneryRandom(2099);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    /** @param {string} row @param {number} low @param {number} high @param {number} step */
    const drawRow = (row, low, high, step) => {
      for (let x = 0; x < W;) {
        const w = 8 + Math.floor(rnd() * step);
        const cluster = 0.55 + 0.45 * Math.sin((x / W) * Math.PI * 2 * 5 + low);
        const h = Math.round(low + (high - low) * rnd() * cluster);
        ctx.fillStyle = row;
        ctx.fillRect(x, H - h, w, h);
        if (rnd() < 0.5) ctx.fillRect(x + 2, H - h - 5, w - 4, 5);
        if (rnd() < 0.3) ctx.fillRect(x + (w >> 1), H - h - 15, 1, 15);
        x += w + (rnd() < 0.25 ? Math.floor(rnd() * 10) : 0);
      }
    };
    drawRow('#ff0000', 34, 100, 26);
    drawRow('#00ff00', 14, 62, 34);
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = `rgba(0,0,255,${0.35 + rnd() * 0.65})`;
      ctx.fillRect(Math.floor(rnd() * W), H - Math.floor(4 + rnd() * rnd() * 84), 1 + Math.floor(rnd() * 2), 1);
    }
  });
  if (texture) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.generateMipmaps = false; // the seam behind the camera would show in the mipmaps
    texture.minFilter = THREE.LinearFilter;
  }
  return texture;
}

/** Soft blotches, seamless in both directions: clouds of the sky. */
export function createNoiseTexture() {
  const size = 128;
  const texture = canvasTexture(size, size, (ctx) => {
    const rnd = sceneryRandom(77);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 260; i++) {
      const r = 4 + rnd() * rnd() * 30;
      const x = rnd() * size;
      const y = rnd() * size;
      for (const dx of [-size, 0, size]) {
        for (const dy of [-size, 0, size]) {
          if (x + dx + r < 0 || x + dx - r > size || y + dy + r < 0 || y + dy - r > size) continue;
          const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
          g.addColorStop(0, 'rgba(255,255,255,0.13)');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
        }
      }
    }
  });
  if (texture) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

export function createSkyBackdrop() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, 3, -1, 1, -1, 3, 1]), 3));
  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...atmosphere,
      uSkyline: { value: createSkylineTexture() },
      uNoise: { value: createNoiseTexture() }
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vec4 far = inverse(projectionMatrix) * vec4(position, 1.0);
        vDir = transpose(mat3(viewMatrix)) * (far.xyz / far.w);
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      ${ATMOSPHERE_GLSL}
      uniform vec3 uCity;
      uniform vec3 uWindowA;
      uniform vec3 uNeonA;
      uniform vec4 uSkyFx;
      uniform float uTime;
      uniform sampler2D uSkyline;
      uniform sampler2D uNoise;
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        float up = max(d.y, 0.0);
        vec3 col = skyTone(d);
        float turn = atan(d.x, -d.z) * 0.15915494;

        // stars
        vec2 q = d.xz / (up + 0.35) * 46.0;
        vec2 cell = floor(q);
        float h = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
        vec2 at = fract(q) - 0.5 - (vec2(fract(h * 57.0), fract(h * 131.0)) - 0.5) * 0.7;
        col += vec3(0.75, 0.82, 1.0) * step(0.86, h) * smoothstep(0.10, 0.02, length(at)) * smoothstep(0.04, 0.35, up) * uSkyFx.x;

        // aurora
        float curtain = texture2D(uNoise, vec2(turn * 5.0 + uTime * 0.004, 0.2 + up * 0.12)).r;
        float band = texture2D(uNoise, vec2(turn * 2.0, 0.7 + uTime * 0.002)).r;
        col += mix(uNeonA, uGlow, up * 1.6) * uSkyFx.z * curtain * smoothstep(0.10 + band * 0.12, 0.22 + band * 0.12, up) * exp(-up * 3.0);

        // sun: a disc with dark bands in its lower half, or a dark one with a bright rim
        vec2 p = vec2(d.x, d.y - uSun.x) / uSun.y;
        float r = length(p) + step(0.0, d.z) * 9.0;
        float edge = fwidth(p.y) * 1.2 + 0.004;
        float disc = smoothstep(1.0 + edge, 1.0 - edge, r);
        float stripe = fract(p.y * 5.5);
        float gap = mix(0.0, 0.62, smoothstep(0.25, -0.95, p.y)) * uSun.w;
        disc *= 1.0 - smoothstep(-edge * 5.5, edge * 5.5, gap - stripe) * step(0.001, gap);
        col = mix(col, sunColor(p.y), disc);
        col += uSunLow * uSkyFx.w * exp(-abs(r - 1.03) * 16.0);

        // thin clouds, lit from the side of the sun
        float cloud = texture2D(uNoise, vec2(turn * 3.0 + uTime * 0.0006, d.y * 3.2)).r;
        cloud = smoothstep(0.42, 0.80, cloud) * smoothstep(0.02, 0.12, up) * smoothstep(0.75, 0.25, up) * uSkyFx.y;
        col = mix(col, uZenith * 0.6 + uHorizon * 0.55 + uGlow * 0.25 / (1.0 + dot(p, p) * 0.35), cloud);

        // skyline
        if (d.y < ${SKYLINE_TOP.toFixed(2)}) {
          vec3 rows = texture2D(uSkyline, vec2(turn * 2.0, max(d.y, 0.0) / ${SKYLINE_TOP.toFixed(2)})).rgb;
          vec3 mist = skyTone(vec3(d.x, 0.0, d.z));
          float low = 1.0 - up / ${SKYLINE_TOP.toFixed(2)};
          vec3 wall = mix(uCity * 0.7, mist, 0.42 + low * 0.35);
          col = mix(col, wall, rows.r);
          wall = mix(uCity * 0.5, mist, 0.12 + low * low * 0.55);
          col = mix(col, wall, rows.g);
          col += uWindowA * rows.b * max(rows.r * 0.35, rows.g) * 0.5;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 100;
  return mesh;
}
