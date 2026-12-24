/** The player's car stays in sight: after a race, after a hit, and from inside. */
import { describe, it, expect, afterEach } from 'vitest';
import { playerVessel } from '../src/entities/player.js';

afterEach(() => {
  playerVessel.setShowroom(false);
  playerVessel.reset();
});

describe('the car on display', () => {
  it('stays in the hangar when the last step of the race is drawn after it', () => {
    playerVessel.reset(900, 3);
    playerVessel.setShowroom(true);
    playerVessel.interpolate(1, 1 / 60);
    expect(playerVessel.root.position.toArray()).toEqual([0, 0.45, 0]);

    playerVessel.setShowroom(false);
    playerVessel.interpolate(1, 1 / 60);
    expect(playerVessel.root.position.z).toBeLessThan(-800);
  });
});
