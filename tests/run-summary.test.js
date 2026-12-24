/** Score and place that the progression engine reports for a run. */
import { describe, it, expect, afterEach } from 'vitest';
import { eventBus, Events } from '../src/core/eventBus.js';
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

describe('place on the result screen', () => {
  it('is the place at the finish line, also when rivals pass while the car rolls out', () => {
    progressionEngine.configureForMode({ rotateCircuits: false, spawnBosses: false, hasRivals: true });
    progressionEngine.reset();
    eventBus.emit(Events.RACE_POSITION_UPDATE, 1, 12, 0);
    eventBus.emit(Events.RACE_POSITION_UPDATE, 3, 12, 0); // after the finish
    const race = { totalLaps: 3, finished: true, dnf: false, position: 1, finishOrder: ['player', 'ai_01'] };
    expect(progressionEngine.finalizeRun(race).racePosition).toBe(1);
  });
});
