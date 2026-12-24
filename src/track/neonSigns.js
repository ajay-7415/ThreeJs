// @ts-check
/**
 * CYBERDRIVE 2099 — Shop and brand signs on masts beside the road: sixteen different ones on a
 * single picture, wide boards and tall blades.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { atmosphere, ATMOSPHERE_GLSL, canvasTexture } from './atmosphere.js';

/** @typedef {{ text: string, sub?: string, ink: string, back: string, solid?: boolean }} Sign */

/** @type {Sign[]} */
const WIDE = [
  { text: 'RAMEN 24H', sub: 'HOT BROTH - LEVEL 9', ink: '#ffb13d', back: '#3a0f08' },
  { text: 'ORBITAL', sub: 'BANK OF THE HIGH CITY', ink: '#6ff0ff', back: '#04243a' },
  { text: 'KAIJU COLA', sub: 'DRINK THE MONSTER', ink: '#fff3e0', back: '#d0143c', solid: true },
  { text: 'NOVA HOTEL', sub: 'ROOMS WITH GRAVITY', ink: '#ff6ad5', back: '#2a0838' },
  { text: 'VOLTA', sub: 'CELLS THAT OUTLIVE YOU', ink: '#10131c', back: '#ffc21a', solid: true },
  { text: 'SYNTH-7', sub: 'LIVE TONIGHT', ink: '#b48cff', back: '#140a3c' },
  { text: 'APEX MOTORS', sub: 'BUILT TO OVERTAKE', ink: '#ffffff', back: '#0a63d8', solid: true },
  { text: 'MEMORY.EX', sub: 'WE BUY YOUR PAST', ink: '#5dffb0', back: '#03281e' }
];
/** @type {Sign[]} */
const TALL = [
  { text: 'HOTEL', ink: '#ff5aa8', back: '#2a0622' },
  { text: 'SUSHI', ink: '#ffffff', back: '#c81e3a', solid: true },
  { text: 'ARCADE', ink: '#50e8ff', back: '#052038' },
  { text: 'KARAOKE', ink: '#ffd84a', back: '#3a1406' },
  { text: 'NOODLE', ink: '#ffa23a', back: '#320c08' },
  { text: 'CLINIC', ink: '#6dffc0', back: '#04281e' },
  { text: 'CLUB', ink: '#10131c', back: '#ff4fc0', solid: true },
  { text: 'PARTS', ink: '#c8a0ff', back: '#1a0c44' }
];

const CELL = 256;

/** @param {CanvasRenderingContext2D} ctx @param {number} w @param {number} h @param {Sign} sign */
function drawPanel(ctx, w, h, sign) {
  ctx.fillStyle = sign.back;
  ctx.fillRect(0, 0, w, h);
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(255,255,255,0.16)');
  shade.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = sign.ink;
  ctx.lineWidth = 5;
  ctx.strokeRect(7, 7, w - 14, h - 14);
  ctx.fillStyle = sign.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
}

function createSignTexture() {
  const texture = canvasTexture(CELL * 4, CELL * 2, (ctx) => {
    WIDE.forEach((sign, i) => {
      ctx.save();
      ctx.translate((i % 4) * CELL, Math.floor(i / 4) * (CELL / 2));
      drawPanel(ctx, CELL, CELL / 2, sign);
      ctx.font = 'bold 40px Orbitron, "Arial Black", sans-serif';
      ctx.fillText(sign.text, CELL / 2, 52, CELL - 36);
      ctx.font = 'bold 17px Rajdhani, Arial, sans-serif';
      ctx.fillText(sign.sub || '', CELL / 2, 95, CELL - 40);
      ctx.fillRect(38, 76, CELL - 76, 3);
      ctx.restore();
    });
    TALL.forEach((sign, i) => {
      ctx.save();
      ctx.translate(i * (CELL / 2), CELL);
      drawPanel(ctx, CELL / 2, CELL, sign);
      const step = (CELL - 36) / sign.text.length;
      ctx.font = `bold ${Math.min(52, Math.floor(step * 0.95))}px Orbitron, "Arial Black", sans-serif`;
      for (let k = 0; k < sign.text.length; k++) ctx.fillText(sign.text[k], CELL / 4, 18 + step * (k + 0.5), CELL / 2 - 30);
      ctx.restore();
    });
  });
  if (texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
  }
  return texture;
}

export const SIGN_KINDS = WIDE.length + TALL.length;
export const isTallSign = (/** @type {number} */ kind) => kind >= WIDE.length;

/** Place of a sign on the picture: left, bottom, width, height. @param {number} kind @param {Float32Array} out @param {number} at */
export function writeSignCell(kind, out, at) {
  const tall = isTallSign(kind);
  const i = tall ? kind - WIDE.length : kind;
  out[at] = tall ? i / 8 : (i % 4) / 4;
  out[at + 1] = tall ? 0 : 0.75 - Math.floor(i / 4) * 0.25;
  out[at + 2] = tall ? 1 / 8 : 1 / 4;
  out[at + 3] = tall ? 0.5 : 0.25;
}

/** A unit panel (centre at the origin) with its back and a mast down to the lower city. */
export function createSignGeometry() {
  const panel = new THREE.BoxGeometry(1, 1, 0.6);
  const uv = panel.attributes.uv;
  // only the front (fifth face) and back show the picture
  for (let i = 0; i < 16; i++) uv.setXY(i, -1, -1);
  const mast = new THREE.BoxGeometry(0.06, 8, 0.4).translate(0, -4.4, -0.2);
  for (let i = 0; i < 24; i++) mast.attributes.uv.setXY(i, -1, -1);
  const merged = mergeGeometries([panel, mast]);
  merged.deleteAttribute('normal');
  panel.dispose();
  mast.dispose();
  return merged;
}

export function createSignMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...atmosphere, uSigns: { value: createSignTexture() } },
    vertexShader: /* glsl */`
      attribute vec4 aCell;
      varying vec2 vAt;
      varying vec4 vCell;
      varying vec3 vWorld;
      void main() {
        vAt = uv;
        vCell = aCell;
        vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */`
      ${ATMOSPHERE_GLSL}
      uniform vec3 uCity;
      uniform sampler2D uSigns;
      varying vec2 vAt;
      varying vec4 vCell;
      varying vec3 vWorld;
      void main() {
        vec3 view = vWorld - cameraPosition;
        float dist = length(view);
        vec3 lit = texture2D(uSigns, vCell.xy + clamp(vAt, 0.01, 0.99) * vCell.zw).rgb * 0.8;
        vec3 col = vAt.x < 0.0 ? uCity * 0.5 : lit;
        gl_FragColor = vec4(mix(col, skyTone(view / dist), hazeAt(dist, vWorld.y) * 0.85), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}
