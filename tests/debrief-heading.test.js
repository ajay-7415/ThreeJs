// @vitest-environment jsdom
/** What the results screen says after a run without laps. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { debriefHeading, overtakesText } from '../src/ui/debriefHeading.js';
import { RaceResultsPanel } from '../src/ui/raceResultsPanel.js';
import { runRating } from '../src/systems/runRewards.js';
import { GameModeId } from '../src/config/constants.js';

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

describe('results of a run without laps or rivals', () => {
  it('names a place only where there were rivals to beat', () => {
    const run = { overtakes: 84, racePosition: 1 };
    expect(overtakesText(run, { modeId: GameModeId.BOSS_GAUNTLET })).toBe('84');
    expect(overtakesText(run, { modeId: GameModeId.TIME_TRIAL })).toBe('84');
    expect(overtakesText(run, { modeId: GameModeId.GRAND_PRIX })).toBe('84 (1st)');
  });

  it.each([[0, 0], [2, 2]])('with %i laps lists %i lap times', (totalLaps, rows) => {
    const panel = new RaceResultsPanel().init(document.createElement('div'));
    panel.show({ modeId: GameModeId.BOSS_GAUNTLET, totalLaps, lapTimesMs: [24000, 25000], bestLapMs: 24000, elapsedMs: 50000, circuitName: 'X' });
    expect(panel.root.querySelectorAll('.race-lap-table tbody tr')).toHaveLength(rows);
  });

  it('gives no top rating to a gauntlet that was not finished', () => {
    expect(runRating(800000, { totalLaps: 0, dnf: true })).toBe('C');
    expect(runRating(800000, { totalLaps: 0, finished: true })).toBe('S+');
  });
});

describe('the way out of a race', () => {
  it('has the same name in the page and in the code that writes it again', () => {
    const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');
    for (const id of ['btn-debrief-hangar', 'btn-quit-hangar']) expect(read('index.html')).toMatch(new RegExp(`id="${id}"[^>]*>MAIN MENU<`));
    expect(read('src/main.js')).toContain("'BACK TO EDITOR' : 'MAIN MENU'");
  });
});
