/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Post-Processing Pipeline, Bloom & Mach Warp Shader
 * GEMINI.md §1.4 & §3.1 Standard:
 * - UnrealBloomPass calibrated for cyberpunk neon glow with dynamic resolution scaling
 * - Enhanced CyberWarpShader with Mach speed radial distortion, EMP refraction shockwave,
 *   shield impact glitch scanlines, and Photo Mode visor filters (Noir, Thermal, CRT)
 * - OutputPass for ACESFilmic tone mapping and sRGB color space
 * - Strictly <= 4 fullscreen passes
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const _vSize = new THREE.Vector2();

export const CyberWarpShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSpeedRatio: { value: 0.0 },
    uBoostKick: { value: 0.0 },
    uEmpWave: { value: 0.0 },
    uDamageGlitch: { value: 0.0 },
    uFilterMode: { value: 0 }, // 0: Standard, 1: Cyber Noir, 2: Thermal Visor, 3: Retro CRT
    uTime: { value: 0.0 }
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
    varying vec2 vUv;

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

      float r = texture2D(tDiffuse, warpedUV + dir * chromOffset).r;
      float g = texture2D(tDiffuse, warpedUV).g;
      float b = texture2D(tDiffuse, warpedUV - dir * chromOffset).b;
      vec3 col = vec3(r, g, b);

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
    }
  `
};

export class PostProcessingEngine {
  constructor() {
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.warpPass = null;
    this.outputPass = null;
    this.isEnabled = true;
    this.bloomResolutionScale = 1.0;
    this.filterMode = 0;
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

      // Pass 3: CyberWarpShader (Mach Warp + EMP Wave + Visor Filters)
      this.warpPass = new ShaderPass(CyberWarpShader);
      this.composer.addPass(this.warpPass);

      // Pass 4: Final ACES Tone Mapping & sRGB OutputPass
      this.outputPass = new OutputPass();
      this.composer.addPass(this.outputPass);

      this.setFilterMode(this.filterMode);
      this._resizeBloom(width, height);
      this.isEnabled = true;
    } catch (err) {
      console.warn('[PostProcessing] Post-processing unavailable, falling back to standard forward renderer:', err);
      this.isEnabled = false;
      this.composer = null;
    }
  }

  setSize(width, height) {
    if (this.composer) {
      try {
        this.composer.setSize(width, height);
        this._resizeBloom(width, height);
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
    this._resizeBloom(_vSize.x, _vSize.y);
  }

  /** composer.setSize gives every pass the full frame size, so bloom is scaled down after it. */
  _resizeBloom(width, height) {
    const scale = this.composer._pixelRatio * this.bloomResolutionScale;
    this.bloomPass.setSize(Math.floor(width * scale), Math.floor(height * scale));
  }

  setBloomEnabled(enabled) {
    if (this.bloomPass) {
      this.bloomPass.enabled = enabled;
    }
  }

  setWarpEnabled(enabled) {
    if (this.warpPass) {
      this.warpPass.enabled = enabled;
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
