/**
 * CYBERDRIVE 2099 - Post-Processing Pipeline & Bloom Engine
 * GEMINI.md §1.4 & §3.1 Standard
 * - UnrealBloomPass calibrated for cyberpunk neon glow
 * - Dynamic resolution scaling for adaptive performance
 * - OutputPass for tone mapping and sRGB color space
 * - Graceful fallback to direct forward render if post-processing is toggled off
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const _vSize = new THREE.Vector2();

// Custom GLSL Mach Distortion & Chromatic Aberration Shader (§3.1 & §3.3)
export const CyberWarpShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSpeedRatio: { value: 0.0 }, // 0.0 (idle) to 1.0 (Mach 3 Overdrive)
    uBoostKick: { value: 0.0 }    // Dynamic shockwave kick during boost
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
    varying vec2 vUv;

    void main() {
      vec2 uv = vUv;
      vec2 center = vec2(0.5, 0.5);
      vec2 dir = uv - center;
      float dist = length(dir);

      // Radial warp scaling with hyper-speed
      float warpFactor = (uSpeedRatio * 0.038 + uBoostKick * 0.065) * dist;
      vec2 warpedUV = uv - dir * warpFactor;

      // Chromatic Aberration (RGB shift radiating outward)
      float chromOffset = (uSpeedRatio * 0.005 + uBoostKick * 0.014) * dist;

      float r = texture2D(tDiffuse, warpedUV + dir * chromOffset).r;
      float g = texture2D(tDiffuse, warpedUV).g;
      float b = texture2D(tDiffuse, warpedUV - dir * chromOffset).b;

      // Subtle dynamic high-speed vignette
      float vignette = smoothstep(1.2, 0.45, dist * (1.0 + uSpeedRatio * 0.22));

      gl_FragColor = vec4(vec3(r, g, b) * vignette, 1.0);
    }
  `
};

class PostProcessingEngine {
  constructor() {
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.warpPass = null;
    this.outputPass = null;
    this.isEnabled = true;
    this.bloomResolutionScale = 1.0; // 1.0 = full, 0.5 = half, 0.25 = quarter
  }

  init(renderer, scene, camera, width, height) {
    try {
      this.composer = new EffectComposer(renderer);

      // 1. Scene Render Pass
      this.renderPass = new RenderPass(scene, camera);
      this.composer.addPass(this.renderPass);

      // 2. High-Tech Cyber Bloom Pass (§3.1)
      const bloomRes = new THREE.Vector2(
        Math.floor(width * this.bloomResolutionScale),
        Math.floor(height * this.bloomResolutionScale)
      );
      this.bloomPass = new UnrealBloomPass(bloomRes, 1.15, 0.45, 0.78);
      this.composer.addPass(this.bloomPass);

      // 3. Mach Warp & Chromatic Aberration Shader Pass (§3.1 & §3.3)
      this.warpPass = new ShaderPass(CyberWarpShader);
      this.composer.addPass(this.warpPass);

      // 4. Final Output Pass with ACES Tone Mapping & sRGB Conversion
      this.outputPass = new OutputPass();
      this.composer.addPass(this.outputPass);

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
        if (this.bloomPass) {
          this.bloomPass.resolution.set(
            Math.floor(width * this.bloomResolutionScale),
            Math.floor(height * this.bloomResolutionScale)
          );
        }
      } catch (e) {
        console.warn('[PostProcessing] Failed to resize composer:', e);
      }
    }
  }

  setBloomScale(scale) {
    this.bloomResolutionScale = Math.max(0.25, Math.min(scale, 1.0));
    if (this.composer && this.bloomPass) {
      this.composer.renderer.getSize(_vSize);
      this.setSize(_vSize.x, _vSize.y);
    }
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

  setWarpEffects(speedRatio = 0, boostKick = 0) {
    if (this.warpPass && this.warpPass.material) {
      this.warpPass.material.uniforms.uSpeedRatio.value = Math.max(0, Math.min(1, speedRatio));
      this.warpPass.material.uniforms.uBoostKick.value = Math.max(0, Math.min(1, boostKick));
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
    // Direct high-efficiency fallback render (§1.4)
    renderer.render(scene, camera);
  }

  dispose() {
    if (this.composer) {
      this.composer.renderTarget1.dispose();
      this.composer.renderTarget2.dispose();
      this.composer = null;
    }
  }
}

export const postProcessing = new PostProcessingEngine();
