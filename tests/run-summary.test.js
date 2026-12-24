/** Score and place that the progression engine reports for a run. */
import { describe, it, expect, afterEach } from 'vitest';
import { progressionEngine } from '../src/systems/progression.js';

afterEach(() => {
  progressionEngine.configureForMode({ rotateCircuits: true, spawnBosses: true });
  progressionEngine.reset();
});

describe('score for driving', () => {
  it('is the same at every frame rate', () => {
    const scoreAt = (fps) => {
      progressionEngine.configureForMode({ rotateCircuits: false, spawnBosses: false });
      progressionEngine.reset();
      for (let i = 0; i < 10 * fps; i++) progressionEngine.update(1 / fps, 80, i);
      return progressionEngine.score;
    };
    for (const fps of [30, 60, 144, 240]) expect(Math.abs(scoreAt(fps) - 1600), `${fps} fps`).toBeLessThanOrEqual(1);
  });
});
