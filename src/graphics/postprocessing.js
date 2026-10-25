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
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

class PostProcessingEngine {
  constructor() {
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.outputPass = null;
    this.isEnabled = true;
    this.bloomResolutionScale = 1.0; // 1.0 = full, 0.5 = half, 0.25 = quarter
  }

  init(renderer, scene, camera, width, height) {
    // Primary render target with float format for HDR bloom range
    const renderTarget = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      samples: 4, // MSAA on composer target (§3.1)
    });

    this.composer = new EffectComposer(renderer, renderTarget);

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

    // 3. Final Output Pass with ACES Tone Mapping & sRGB Conversion
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
  }

  setSize(width, height) {
    if (this.composer) {
      this.composer.setSize(width, height);
      if (this.bloomPass) {
        this.bloomPass.resolution.set(
          Math.floor(width * this.bloomResolutionScale),
          Math.floor(height * this.bloomResolutionScale)
        );
      }
    }
  }

  setBloomScale(scale) {
    this.bloomResolutionScale = Math.max(0.25, Math.min(scale, 1.0));
    if (this.composer && this.bloomPass) {
      const size = new THREE.Vector2();
      this.composer.renderer.getSize(size);
      this.setSize(size.x, size.y);
    }
  }

  setBloomEnabled(enabled) {
    if (this.bloomPass) {
      this.bloomPass.enabled = enabled;
    }
  }

  render(renderer, scene, camera) {
    if (this.isEnabled && this.composer) {
      this.composer.render();
    } else {
      // Direct high-efficiency fallback render (§1.4)
      renderer.render(scene, camera);
    }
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
