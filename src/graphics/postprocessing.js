/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Post-Processing Pipeline, Bloom & Mach Warp Shader
 * GEMINI.md §1.4 & §3.1 Standard:
 * - UnrealBloomPass calibrated for cyberpunk neon glow with dynamic resolution scaling
 * - Enhanced CyberWarpShader with Mach speed radial distortion, EMP refraction shockwave,
 *   shield impact glitch scanlines, and Photo Mode visor filters (Noir, Thermal, CRT)
 * - The same shader smooths staircase edges: 1 ms at 720p on Intel UHD graphics, where scene
 *   buffers with 2 or 4 samples cost 5 to 9 ms
 * - The same shader ends with the ACESFilmic tone mapping and sRGB conversion, so the picture
 *   goes to the screen in one full-screen draw instead of two
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const _vSize = new THREE.Vector2();

export const CyberWarpShader = {
  defines: { EDGE_STEPS: 6 },
  uniforms: {
    tDiffuse: { value: null },
    uSpeedRatio: { value: 0.0 },
    uBoostKick: { value: 0.0 },
    uEmpWave: { value: 0.0 },
    uDamageGlitch: { value: 0.0 },
    uFilterMode: { value: 0 }, // 0: Standard, 1: Cyber Noir, 2: Thermal Visor, 3: Retro CRT
    uTime: { value: 0.0 },
    uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) }, // size of a pixel of tDiffuse
    uSmoothEdges: { value: false }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uSpeedRatio;
    uniform float uBoostKick;
    uniform float uEmpWave;
    uniform float uDamageGlitch;
    uniform int uFilterMode;
    uniform float uTime;
    uniform vec2 uTexel;
    uniform bool uSmoothEdges;
    varying vec2 vUv;

    vec3 sceneAt(vec2 uv) {
      return textureLod(tDiffuse, uv, 0.0).rgb;
    }

    // Neon is many times brighter than white: mixed as it is, one part in ten of it would
    // still look like all of it and the edge would stay a staircase. So mix it squeezed to 0..1.
    vec3 squeeze(vec3 c) {
      return c / (1.0 + max(c.r, max(c.g, c.b)));
    }
    vec3 unsqueeze(vec3 c) {
      return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.001);
    }
    // the root makes steps between dark tones count as much as the eye sees them
    float brightness(vec3 squeezed) {
      return sqrt(dot(squeezed, vec3(0.299, 0.587, 0.114)));
    }
    float brightnessAt(vec2 uv) {
      return brightness(squeeze(sceneAt(uv)));
    }

    /**
     * Edge smoothing after FXAA 3.11: find the edge a pixel lies on, follow it both ways to its
     * next steps, and mix in the pixel across the edge by how close the step is.
     */
    vec3 smoothEdge(vec2 uv, vec3 here) {
      vec2 px = uTexel;
      vec3 mSq = squeeze(here);
      vec3 nSq = squeeze(sceneAt(uv + vec2(0.0, px.y)));
      vec3 sSq = squeeze(sceneAt(uv - vec2(0.0, px.y)));
      vec3 eSq = squeeze(sceneAt(uv + vec2(px.x, 0.0)));
      vec3 wSq = squeeze(sceneAt(uv - vec2(px.x, 0.0)));
      float m = brightness(mSq);
      float n = brightness(nSq);
      float s = brightness(sSq);
      float e = brightness(eSq);
      float w = brightness(wSq);
      float most = max(m, max(max(n, s), max(e, w)));
      float range = most - min(m, min(min(n, s), min(e, w)));
      if (range < max(0.05, most * 0.14)) return here;

      float ne = brightnessAt(uv + px);
      float sw = brightnessAt(uv - px);
      float nw = brightnessAt(uv + vec2(-px.x, px.y));
      float se = brightnessAt(uv + vec2(px.x, -px.y));
      float levelSteps = abs(nw + sw - 2.0 * w) + 2.0 * abs(n + s - 2.0 * m) + abs(ne + se - 2.0 * e);
      float uprightSteps = abs(nw + ne - 2.0 * n) + 2.0 * abs(w + e - 2.0 * m) + abs(sw + se - 2.0 * s);
      bool level = levelSteps >= uprightSteps;

      // the side of the pixel the edge is on
      float plus = level ? n : e;
      float minus = level ? s : w;
      bool up = abs(plus - m) >= abs(minus - m);
      vec3 across = level ? (up ? nSq : sSq) : (up ? eSq : wSq);
      float other = up ? plus : minus;
      float slope = abs(other - m) * 0.25;
      float mean = (other + m) * 0.5;
      vec2 normal = (level ? vec2(0.0, px.y) : vec2(px.x, 0.0)) * (up ? 1.0 : -1.0);
      vec2 along = level ? vec2(px.x, 0.0) : vec2(0.0, px.y);

      // walk along the border between both pixels until the brightness leaves the mean
      vec2 start = uv + normal * 0.5;
      float aheadBy = 1.0;
      float backBy = 1.0;
      float aheadEnd = brightnessAt(start + along) - mean;
      float backEnd = brightnessAt(start - along) - mean;
      float stride = 1.5;
      for (int i = 0; i < EDGE_STEPS; i++) {
        bool aheadOn = abs(aheadEnd) < slope;
        bool backOn = abs(backEnd) < slope;
        if (!aheadOn && !backOn) break;
        if (aheadOn) {
          aheadBy += stride;
          aheadEnd = brightnessAt(start + along * aheadBy) - mean;
        }
        if (backOn) {
          backBy += stride;
          backEnd = brightnessAt(start - along * backBy) - mean;
        }
        stride = min(stride * 1.5, 4.0);
      }
      float nearest = min(aheadBy, backBy);
      float end = aheadBy < backBy ? aheadEnd : backEnd;
      bool crosses = (end < 0.0) != (m < mean);
      float share = crosses ? 0.5 - nearest / (aheadBy + backBy) : 0.0;

      // single bright or dark pixels: thin lines far away
      float around = (2.0 * (n + s + e + w) + ne + nw + se + sw) / 12.0;
      float lone = smoothstep(0.0, 1.0, clamp(abs(around - m) / range, 0.0, 1.0));
      share = max(share, lone * lone * 0.6);
      return unsqueeze(mix(mSq, across, share));
    }

    void main() {
      vec2 uv = vUv;
      vec2 center = vec2(0.5, 0.5);
      vec2 dir = uv - center;
      float dist = length(dir);

      // 1. EMP Shockwave Ring Refraction
      float empRing = 0.0;
      if (uEmpWave > 0.01) {
        float ringRadius = (1.0 - uEmpWave) * 0.85;
        float ringBand = smoothstep(0.08, 0.0, abs(dist - ringRadius));
        empRing = ringBand * uEmpWave * 0.045;
      }

      // 2. Damage Glitch Horizontal Scanline Shift
      float glitchShift = 0.0;
      if (uDamageGlitch > 0.01) {
        float band = step(0.82, fract(sin(floor(uv.y * 28.0) * 43.758 + uTime * 19.0)));
        glitchShift = band * uDamageGlitch * 0.018;
      }

      // 3. Radial Mach Warp & Chromatic Aberration
      float warpFactor = (uSpeedRatio * 0.038 + uBoostKick * 0.065) * dist - empRing;
      vec2 warpedUV = uv - dir * warpFactor + vec2(glitchShift, 0.0);

      float chromOffset = (uSpeedRatio * 0.005 + uBoostKick * 0.014 + uDamageGlitch * 0.012) * dist + empRing * 0.6;

      vec3 mid = sceneAt(warpedUV);
      vec3 col = uSmoothEdges ? smoothEdge(warpedUV, mid) : mid;
      // red and blue drift apart by what they differ from the middle
      col.r = max(0.0, col.r + sceneAt(warpedUV + dir * chromOffset).r - mid.r);
      col.b = max(0.0, col.b + sceneAt(warpedUV - dir * chromOffset).b - mid.b);

      // 4. Optional Photo Mode / Visor Filters
      if (uFilterMode == 1) {
        // High-Contrast Cyber Noir with Cyan/Magenta Neon Retention
        float luma = dot(col, vec3(0.299, 0.587, 0.114));
        float neonness = max(col.b - col.g * 0.5, col.r - col.g * 0.6);
        col = mix(vec3(luma * 1.15), col * 1.25, clamp(neonness * 2.5, 0.0, 1.0));
      } else if (uFilterMode == 2) {
        // Tactical Thermal Vision
        float heat = dot(col, vec3(0.35, 0.45, 0.20));
        vec3 cold = vec3(0.04, 0.08, 0.28);
        vec3 mid = vec3(0.85, 0.12, 0.45);
        vec3 hot = vec3(1.0, 0.92, 0.25);
        col = mix(cold, mid, smoothstep(0.0, 0.5, heat));
        col = mix(col, hot, smoothstep(0.45, 0.95, heat));
      } else if (uFilterMode == 3) {
        // Synthwave Retro CRT Scanlines
        float scan = 0.86 + 0.14 * sin(uv.y * 420.0);
        col *= scan;
      }

      // 5. Dynamic High-Speed Edge Vignette
      float vignette = smoothstep(1.22, 0.44, dist * (1.0 + uSpeedRatio * 0.22));
      gl_FragColor = vec4(col * vignette, 1.0);

      // 6. Tone mapping and sRGB, which three.js fills in for whatever is drawn to the screen
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `
};

export class PostProcessingEngine {
  constructor() {
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.warpPass = null;
    this.isEnabled = true;
    this.bloomResolutionScale = 1.0;
    this.filterMode = 0;
    this.smoothEdges = true;
  }

  /** Build the pass chain; a second call (restored GPU context) replaces the previous one. */
  init(renderer, scene, camera, width, height) {
    this.dispose();
    try {
      this.composer = new EffectComposer(renderer);

      // Pass 1: Scene Forward Render
      this.renderPass = new RenderPass(scene, camera);
      this.composer.addPass(this.renderPass);

      // Pass 2: Selective UnrealBloomPass (§3.1)
      const bloomRes = new THREE.Vector2(
        Math.floor(width * this.bloomResolutionScale),
        Math.floor(height * this.bloomResolutionScale)
      );
      this.bloomPass = new UnrealBloomPass(bloomRes, 1.15, 0.45, 0.78);
      this.composer.addPass(this.bloomPass);

      // Pass 3: CyberWarpShader (Mach Warp + EMP Wave + Visor Filters + tone mapping). It is the
      // last pass and has to stay enabled: it is what reaches the screen.
      this.warpPass = new ShaderPass(CyberWarpShader);
      this.composer.addPass(this.warpPass);

      this.setFilterMode(this.filterMode);
      this.setSmoothEdges(this.smoothEdges);
      this._resizePasses(width, height);
      this.isEnabled = true;
    } catch (err) {
      console.warn('[PostProcessing] Post-processing unavailable, falling back to standard forward renderer:', err);
      this.isEnabled = false;
      this.composer = null;
    }
  }

  /** The buffer the 3D scene is drawn into, or null when it goes straight to the screen. */
  get sceneTarget() {
    return this.isEnabled && this.composer ? this.composer.readBuffer : null;
  }

  setSize(width, height) {
    if (this.composer) {
      try {
        this.composer.setSize(width, height);
        this._resizePasses(width, height);
      } catch (e) {
        console.warn('[PostProcessing] Failed to resize composer:', e);
      }
    }
  }

  /**
   * The composer copies the renderer's pixel ratio once, when it is built: without this call a
   * quality change resizes only the canvas and every pass keeps its old cost.
   * @param {number} pixelRatio
   * @param {number} bloomScale  bloom buffers relative to the frame (0.25..1)
   */
  setResolution(pixelRatio, bloomScale) {
    this.bloomResolutionScale = Math.max(0.25, Math.min(bloomScale, 1.0));
    if (!this.composer) return;
    this.composer.setPixelRatio(pixelRatio);
    this.composer.renderer.getSize(_vSize);
    this._resizePasses(_vSize.x, _vSize.y);
  }

  /** composer.setSize gives every pass the full frame size: scale bloom down, tell the last pass its pixels. */
  _resizePasses(width, height) {
    const scale = this.composer._pixelRatio * this.bloomResolutionScale;
    this.bloomPass.setSize(Math.floor(width * scale), Math.floor(height * scale));
    const frame = this.composer.renderTarget1;
    this.warpPass.material.uniforms.uTexel.value.set(1 / frame.width, 1 / frame.height);
  }

  /** The scene buffers have one sample per pixel at every level; the final pass smooths edges instead. */
  setSmoothEdges(enabled) {
    this.smoothEdges = !!enabled;
    if (this.warpPass) this.warpPass.material.uniforms.uSmoothEdges.value = this.smoothEdges;
  }

  setBloomEnabled(enabled) {
    if (this.bloomPass) {
      this.bloomPass.enabled = enabled;
    }
  }

  setFilterMode(modeIndex = 0) {
    this.filterMode = modeIndex | 0;
    if (this.warpPass && this.warpPass.material) {
      this.warpPass.material.uniforms.uFilterMode.value = this.filterMode;
    }
  }

  setWarpEffects(speedRatio = 0, boostKick = 0, empWave = 0, damageGlitch = 0, dt = 0.016) {
    if (this.warpPass && this.warpPass.material) {
      const u = this.warpPass.material.uniforms;
      u.uSpeedRatio.value = Math.max(0, Math.min(1, speedRatio));
      u.uBoostKick.value = Math.max(0, Math.min(1, boostKick));
      if (empWave > 0) {
        u.uEmpWave.value = Math.max(u.uEmpWave.value, empWave);
      } else {
        u.uEmpWave.value *= Math.exp(-3.5 * dt);
      }
      if (damageGlitch > 0) {
        u.uDamageGlitch.value = Math.max(u.uDamageGlitch.value, damageGlitch);
      } else {
        u.uDamageGlitch.value *= Math.exp(-5.0 * dt);
      }
      u.uTime.value += dt;
    }
  }

  render(renderer, scene, camera) {
    if (this.isEnabled && this.composer) {
      try {
        this.composer.render();
        return;
      } catch (err) {
        console.warn('[PostProcessing] Composer render failed, disabling:', err);
        this.isEnabled = false;
      }
    }
    renderer.render(scene, camera);
  }

  dispose() {
    if (this.composer) {
      for (const pass of this.composer.passes) pass.dispose();
      this.composer.dispose();
      this.composer = null;
    }
  }
}

export const postProcessing = new PostProcessingEngine();
