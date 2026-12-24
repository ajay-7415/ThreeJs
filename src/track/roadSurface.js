// @ts-check
/**
 * CYBERDRIVE 2099 — Wet asphalt. Real reflections would need a second picture of the scene; here
 * each pixel follows its mirrored view ray to an imagined wall of neon beside the road and into
 * the sky, which costs two texture reads and no lights.
 */

import * as THREE from 'three';
import { atmosphere, ATMOSPHERE_GLSL, canvasTexture, sceneryRandom } from './atmosphere.js';

/** Paint in red, grain of the asphalt in green, standing water in blue. 33 m wide, 25 m long. */
function createRoadTexture() {
  const size = 512;
  const texture = canvasTexture(size, size, (ctx) => {
    const rnd = sceneryRandom(66);
    const image = ctx.createImageData(size, size);
    for (let i = 0; i < image.data.length; i += 4) {
      image.data[i + 1] = 90 + rnd() * 120;
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    ctx.globalCompositeOperation = 'lighter';

    // water: long shapes, seamless along the road
    for (let i = 0; i < 26; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const r = 18 + rnd() * 46;
      for (const dy of [-size, 0, size]) {
        ctx.save();
        ctx.translate(x, y + dy);
        ctx.scale(0.75, 1.7);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        g.addColorStop(0, 'rgba(0,0,255,0.55)');
        g.addColorStop(0.6, 'rgba(0,0,255,0.35)');
        g.addColorStop(1, 'rgba(0,0,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.restore();
      }
    }

    // paint: edge lines, dashes between the three lanes, an arrow in the middle
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(12, 0, 8, size);
    ctx.fillRect(size - 20, 0, 8, size);
    for (let y = 24; y < size; y += 128) {
      ctx.fillRect(168, y, 6, 72);
      ctx.fillRect(338, y, 6, 72);
    }
    ctx.strokeStyle = 'rgba(255,0,0,0.5)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(226, 64); // the top of the picture is the near end
    ctx.lineTo(256, 100);
    ctx.lineTo(286, 64);
    ctx.stroke();
    // joints between the slabs
    ctx.fillStyle = 'rgba(255,0,0,0.07)';
    for (let y = 0; y < size; y += 256) ctx.fillRect(20, y, size - 40, 3);
  });
  if (texture) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
  }
  return texture;
}

/** The skyway: edge lines and arrows, unlike the lanes of the road. Channels as above. */
function createDeckTexture() {
  const texture = canvasTexture(128, 128, (ctx) => {
    ctx.fillStyle = 'rgb(0,148,60)';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgb(255,148,60)';
    ctx.fillRect(3, 0, 4, 128);
    ctx.fillRect(121, 0, 4, 128);
    ctx.fillStyle = 'rgb(60,148,60)';
    ctx.fillRect(0, 0, 128, 2); // joint between deck plates
    ctx.strokeStyle = 'rgb(200,148,60)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(44, 48); // the top of the picture is the near end
    ctx.lineTo(64, 84);
    ctx.lineTo(84, 48);
    ctx.stroke();
  });
  if (texture) {
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
  }
  return texture;
}

/** The imagined wall of lights: first neon in red, second in green, warm windows in blue; dark at the top. */
function createLightWallTexture() {
  const W = 256;
  const H = 64;
  const texture = canvasTexture(W, H, (ctx) => {
    const rnd = sceneryRandom(5150);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    /** @param {string} rgb @param {number} n @param {number} w @param {number} h @param {number} a */
    const blobs = (rgb, n, w, h, a) => {
      for (let i = 0; i < n; i++) {
        const bw = w * (0.4 + rnd());
        const bh = h * (0.5 + rnd());
        const x = rnd() * W;
        const y = H - 2 - rnd() * 26 - bh / 2;
        for (const dx of [-W, 0, W]) {
          ctx.save();
          ctx.translate(x + dx, y);
          ctx.scale(bw, bh);
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
          g.addColorStop(0, `rgba(${rgb},${a})`);
          g.addColorStop(1, `rgba(${rgb},0)`);
          ctx.fillStyle = g;
          ctx.fillRect(-1, -1, 2, 2);
          ctx.restore();
        }
      }
    };
    blobs('255,0,0', 9, 9, 22, 0.9);
    blobs('0,255,0', 9, 9, 22, 0.9);
    blobs('0,0,255', 26, 6, 18, 0.5);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, 3);
  });
  if (texture) texture.wrapS = THREE.RepeatWrapping;
  return texture;
}

/** What the car shines on the road; kept up to date by the track manager. */
export const roadLights = {
  uCar: { value: new THREE.Vector3() },
  uCarGlow: { value: new THREE.Color(0) }
};

/**
 * @param {number} lineHex  colour of the paint
 * @param {number} width  of the surface (m)
 * @param {{ deck?: boolean }} [options]  deck: the skyway, with its own paint and one colour
 */
export function createRoadMaterial(lineHex, width, options = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...atmosphere,
      ...roadLights,
      uLine: { value: new THREE.Color(lineHex) },
      uRail: options.deck ? { value: new THREE.Color(lineHex) } : atmosphere.uNeonB,
      uWet: { value: 0.6 },
      uRoad: { value: options.deck ? createDeckTexture() : createRoadTexture() },
      uLightWall: { value: createLightWallTexture() }
    },
    vertexShader: /* glsl */`
      varying vec2 vAt;
      varying vec3 vWorld;
      varying vec3 vN;
      varying vec4 vCourse;
      attribute vec4 aCourse;
      void main() {
        vAt = uv;
        vCourse = aCourse;
        vWorld = position; // the ribbon is written in world space
        vN = normal;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      ${ATMOSPHERE_GLSL}
      const float RAIL_LIGHT = ${options.deck ? '0.35' : '1.0'};
      uniform vec3 uCity;
      uniform vec3 uWindowA;
      uniform vec3 uNeonA;
      uniform vec3 uNeonB;
      uniform vec3 uLine;
      uniform vec3 uRail;
      uniform vec3 uCar;
      uniform vec3 uCarGlow;
      uniform float uWet;
      uniform sampler2D uRoad;
      uniform sampler2D uLightWall;
      varying vec2 vAt;
      varying vec3 vWorld;
      varying vec3 vN;
      varying vec4 vCourse; // to the right, distance along the course

      void main() {
        vec3 view = vWorld - cameraPosition;
        float dist = length(view);
        vec3 d = view / dist;
        float across = (vAt.x - 0.5) * ${width.toFixed(1)};
        vec3 map = texture2D(uRoad, vec2(vAt.x, vAt.y * ${options.deck ? '4.0' : '2.0'})).rgb;
        float water = smoothstep(0.20, 0.75, map.b) * uWet;

        // rough where dry, a mirror where water stands
        float grain = map.g - 0.58;
        vec3 n = normalize(vN);
        vec3 r = reflect(d, normalize(n + vec3(grain, 0.0, grain) * mix(0.10, 0.015, water)));
        float facing = 1.0 - clamp(dot(-d, n), 0.0, 1.0);
        float f2 = facing * facing;
        float mirror = (0.05 + 0.95 * f2 * f2 * facing) * mix(0.42, 0.95, water) * (0.45 + 0.55 * uWet);

        // sky, and the sun drawn out into a long streak
        vec3 shine = skyTone(vec3(r.x, r.y * 0.6, r.z)) * 0.55;
        float streak = r.x / (uSun.y * 0.8 + 0.03);
        shine += uSunLow * smoothstep(0.2, -0.6, r.z) * exp(-streak * streak) * 0.55;

        // neon beside the road
        vec3 right = normalize(vCourse.xyz);
        vec3 onward = cross(n, right);
        float aside = dot(r, right);
        float out_ = sign(aside);
        float reach = (40.0 - out_ * across) / max(abs(aside), 0.02);
        vec2 hit = vec2(vCourse.w + dot(r, onward) * reach, r.y * reach);
        vec3 wall = texture2D(uLightWall, vec2(hit.x / 210.0 + out_ * 0.21, hit.y / 85.0)).rgb;
        shine += (uNeonA * wall.r + uNeonB * wall.g + uWindowA * wall.b * 0.7) * (0.35 + 1.05 * exp(-dist * 0.012));

        vec3 col = (uCity * 0.20 + vec3(0.006)) * (0.75 + grain * 0.9) * (1.0 - water * 0.45);
        col += shine * mirror;

        // rails light the edges of the road
        float edge = ${(width / 2).toFixed(1)} - abs(across);
        vec3 rail = across < 0.0 ? uLine : uRail;
        col += rail * RAIL_LIGHT * (0.20 * exp(-edge * 0.55) + 0.05 * exp(-edge * 0.16)) * (0.7 + water * 0.6);

        // head lamps in front of the car, its own glow around it
        vec3 car = vWorld - uCar;
        float ahead = dot(car, onward);
        float side_ = dot(car, right) / (2.4 + max(ahead, 0.0) * 0.16);
        float beam = smoothstep(0.0, 9.0, ahead) * exp(-ahead * 0.045) * exp(-side_ * side_);
        col += vec3(0.62, 0.72, 0.85) * beam * step(0.001, uCarGlow.r + uCarGlow.g + uCarGlow.b) * (0.10 + map.g * 0.06);
        col += uCarGlow * 0.12 / (1.0 + dot(car, car) * 0.12);

        // paint
        float isEdge = step(edge, 2.0);
        vec3 paint = mix(mix(uLine, vec3(1.0), 0.55) * 0.72, rail * (0.55 + 0.5 * RAIL_LIGHT), isEdge);
        col = mix(col, paint * (1.0 + beam * 0.5), map.r);

        gl_FragColor = vec4(mix(col, skyTone(d), hazeAt(dist, vWorld.y) * 0.9), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}
