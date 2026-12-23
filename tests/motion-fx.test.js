import { describe, it, expect } from 'vitest';
import { particleSystem, BurstColor } from '../src/entities/particles.js';

const alive = () => particleSystem.expLife.reduce((n, life) => n + (life > 0 ? 1 : 0), 0);
const settle = () => {
  for (let i = 0; i < 120; i++) particleSystem.update(1 / 60, 0, false);
};

describe('particle bursts', () => {
  it('scale with the quality tier, fade out and are not drawn when none is alive', () => {
    settle();
    expect(particleSystem.expPoints.visible).toBe(false);
    particleSystem.setQuality(0.3);
    particleSystem.burst(0, 1, 0, 0, 2, 0, 3, BurstColor.DUST, 0.5, 5, 20);
    expect(alive()).toBe(6);
    particleSystem.setQuality(1);
    particleSystem.burst(0, 1, 0, 0, 2, 0, 3, BurstColor.DUST, 0.5, 5, 20);
    expect(alive()).toBe(26);

    particleSystem.update(1 / 60, 0, false);
    expect(particleSystem.expPoints.visible).toBe(true);
    const i = particleSystem.expLife.findIndex((life) => life > 0) * 3;
    const before = particleSystem.expColor[i];
    particleSystem.update(1 / 60, 0, false);
    expect(particleSystem.expColor[i]).toBeLessThan(before);
    settle();
    expect(alive()).toBe(0);
    expect(particleSystem.expPoints.visible).toBe(false);
  });

  it('never grow past the pool', () => {
    const buffer = particleSystem.expPos;
    particleSystem.burst(0, 1, 0, 0, 2, 0, 3, BurstColor.SPARK, 0.5, 5, 5000);
    expect(alive()).toBe(particleSystem.expCount);
    expect(particleSystem.expPos).toBe(buffer);
    settle();
  });
});
