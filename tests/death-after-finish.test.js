/** A race that has just ended is not ended, and paid, a second time by a late hit. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('dying after the finish', () => {
  it('is ignored once the race is over', () => {
    // main.js cannot be loaded without a GPU, so the guard is checked as text
    const handler = readFileSync('src/main.js', 'utf8').split('Events.PLAYER_DEATH, () => {')[1];
    const guard = handler.indexOf('if (!gameState.is(GameState.PLAYING)) return;');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(handler.indexOf('licenceRun.finish()'));
    expect(guard).toBeLessThan(handler.indexOf('raceSession.abandon()'));
  });
});
