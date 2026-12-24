import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { CyberWarpShader, PostProcessingEngine } from '../src/graphics/postprocessing.js';
import { QUALITY_TIERS } from '../src/graphics/quality.js';

function engineWithFakePasses() {
  const pp = new PostProcessingEngine();
  const frame = { width: 1280, height: 720 };
  pp.bloomPass = /** @type {any} */ ({ setSize: vi.fn() });
  pp.warpPass = /** @type {any} */ ({ material: { uniforms: THREE.UniformsUtils.clone(CyberWarpShader.uniforms) } });
  pp.composer = /** @type {any} */ ({
    _pixelRatio: 1,
    renderTarget1: frame,
    renderer: { getSize: (v) => v.set(1280, 720) },
    setPixelRatio(r) { this._pixelRatio = r; Object.assign(frame, { width: 1280 * r, height: 720 * r }); },
    setSize: (w, h) => Object.assign(frame, { width: w, height: h })
  });
  return { pp, u: pp.warpPass.material.uniforms };
}

describe('edge smoothing in the final pass', () => {
  it('is on at every quality level but the lowest', () => {
    expect(QUALITY_TIERS.map((t) => t.smoothEdges)).toEqual([false, true, true, true]);
  });

  it('can be switched without another shader', () => {
    const { pp, u } = engineWithFakePasses();
    pp.setSmoothEdges(false);
    expect(u.uSmoothEdges.value).toBe(false);
    pp.setSmoothEdges(true);
    expect(u.uSmoothEdges.value).toBe(true);
  });

  it('knows the size of a pixel after a change of quality or window', () => {
    const { pp, u } = engineWithFakePasses();
    pp.setResolution(1.5, 0.75);
    expect(u.uTexel.value.toArray()).toEqual([1 / 1920, 1 / 1080]);
    pp.setSize(800, 400);
    expect(u.uTexel.value.toArray()).toEqual([1 / 800, 1 / 400]);
  });
});
