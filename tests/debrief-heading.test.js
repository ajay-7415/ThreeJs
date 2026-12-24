/** What the results screen says after a run without laps. */
import { describe, it, expect } from 'vitest';
import { debriefHeading } from '../src/ui/debriefHeading.js';

describe('results heading of a run without laps', () => {
  it('celebrates a gauntlet whose bosses are all beaten', () => {
    expect(debriefHeading({ totalLaps: 0, finished: true, dnf: false, position: 1 })).toMatchObject({ title: 'VICTORY', alert: false });
  });
  it('says when a run was not finished', () => {
    expect(debriefHeading({ totalLaps: 0, finished: false, dnf: true }).title).toBe('DID NOT FINISH');
  });
  it('keeps the wreck for an endless run that ends in a crash', () => {
    expect(debriefHeading({ totalLaps: 0, finished: false, dnf: false }).title).toBe('HYPERCAR WRECKED');
  });
});
