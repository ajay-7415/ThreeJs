/**
 * Render quality: the composer follows the tier's resolution, and the adaptive policy can
 * climb back up on a display whose frame time is capped by vsync.
 */

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { PostProcessingEngine } from '../src/graphics/postprocessing.js';
import { AdaptiveQuality, QUALITY_TIERS, tierIndexOf } from '../src/graphics/quality.js';

const VSYNC_60 = 1 / 60;
const SLOW = 1 / 40;

/** @returns {number} seconds until the tier changed, or Infinity */
function secondsToChange(q, dt, limitS) {
  for (let t = 0; t < limitS; t += dt) if (q.sample(dt)) return t;
  return Infinity;
}

describe('AdaptiveQuality', () => {
  it('steps down only after a sustained overrun, and never below the lowest tier', () => {
    const q = new AdaptiveQuality(1);
    for (let i = 0; i < 20; i++) expect(q.sample(SLOW)).toBe(false); // a half-second hitch
    expect(secondsToChange(q, SLOW, 10)).toBeLessThan(4);
    expect(q.index).toBe(0);
    expect(secondsToChange(q, SLOW, 30)).toBe(Infinity);
  });

  it('recovers on a 60 Hz display, where frames never look faster than 16.7 ms', () => {
    const q = new AdaptiveQuality(3);
    secondsToChange(q, SLOW, 10);
    expect(q.index).toBe(2);
    expect(secondsToChange(q, VSYNC_60, 60)).toBeLessThan(30);
    expect(q.index).toBe(3);
    expect(secondsToChange(q, VSYNC_60, 60)).toBe(Infinity); // the player's choice is the ceiling
  });

  it('waits longer after each failed try, so quality does not flicker', () => {
    const q = new AdaptiveQuality(3);
    secondsToChange(q, SLOW, 10);
    const waits = [];
    for (let i = 0; i < 4; i++) {
      waits.push(secondsToChange(q, VSYNC_60, 400)); // tries tier 3...
      secondsToChange(q, SLOW, 10); // ...which this GPU cannot hold
      expect(q.index).toBe(2);
    }
    for (let i = 1; i < waits.length; i++) expect(waits[i]).toBeGreaterThan(waits[i - 1] * 1.8);
  });

  it('climbs quickly when a fast display shows real headroom', () => {
    const q = new AdaptiveQuality(3);
    secondsToChange(q, SLOW, 10);
    expect(secondsToChange(q, 1 / 144, 30)).toBeLessThan(8);
  });

  it('maps saved ids to tiers and unknown ones to the default', () => {
    expect(QUALITY_TIERS.map((t) => tierIndexOf(t.id))).toEqual([0, 1, 2, 3]);
    for (const bad of ['medium', undefined, 7]) expect(QUALITY_TIERS[tierIndexOf(bad)].id).toBe('high');
  });
});

describe('post-processing resolution', () => {
  const build = (filterMode = 0) => {
    const renderer = /** @type {any} */ ({ getSize: (v) => v.set(1000, 600), getPixelRatio: () => 2 });
    const pp = new PostProcessingEngine();
    pp.setFilterMode(filterMode);
    const init = () => pp.init(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), 1000, 600);
    init();
    return { pp, init };
  };

  it('applies the pixel ratio and bloom scale to the buffers that are drawn', () => {
    const { pp } = build();
    expect(pp.composer.renderTarget1.width).toBe(2000);
    pp.setResolution(1.25, 0.5);
    expect(pp.composer.renderTarget1.width).toBe(1250);
    expect(pp.bloomPass.renderTargetBright.width).toBe(313); // the pass halves its input: 625 / 2
  });

  it('keeps the bloom scale when the window is resized', () => {
    const { pp } = build();
    pp.setResolution(1, 0.5);
    pp.setSize(800, 400);
    expect(pp.composer.renderTarget1.width).toBe(800);
    expect(pp.bloomPass.renderTargetBright.width).toBe(200);
  });

  it('rebuilding after a lost context frees the old passes and keeps the visor filter', () => {
    const { pp, init } = build();
    pp.setFilterMode(2);
    const freed = [];
    pp.composer.renderTarget1.addEventListener('dispose', () => freed.push('composer'));
    pp.bloomPass.renderTargetBright.addEventListener('dispose', () => freed.push('bloom'));
    init();
    expect(freed.sort()).toEqual(['bloom', 'composer']);
    expect(pp.warpPass.material.uniforms.uFilterMode.value).toBe(2);
  });
});
