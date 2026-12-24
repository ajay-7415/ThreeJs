/** Position and score that a run reports at its end. */
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { RaceSession } from '../src/race/raceSession.js';
import { PersonalBestStore } from '../src/race/personalBests.js';
import { EventBus } from '../src/core/eventBus.js';
import { CareerState, buildRaceResultFromSession } from '../src/career/careerState.js';
import { GameModeId, CONFIG } from '../src/config/constants.js';

const { STEP } = CONFIG.PHYSICS;

describe('endless run against rivals', () => {
  it('reports the place the player held when the run ended, not a win', () => {
    const session = new RaceSession({ bus: new EventBus(), pbStore: new PersonalBestStore(null) });
    const ids = CONFIG.AI_RIVALS.map((r) => r.id);
    const competitors = [...ids.slice(0, 7), 'player', ...ids.slice(7)].map((id) => ({ id, isPlayer: id === 'player', s: 0 }));
    let pointsPaid = 0;
    session.attach({ grid: { competitors, finishRace: () => { pointsPaid++; return []; } } });
    session.configure({ modeId: GameModeId.OVERDRIVE_ENDLESS, countdown: false });
    session.begin();
    for (let i = 0; i < 60; i++) session.afterStep(STEP, i);

    const result = session.abandon();
    expect(result).toMatchObject({ dnf: false, position: 8 });
    expect(result.finishOrder[7]).toBe('player');
    expect(buildRaceResultFromSession(result)).toMatchObject({ dnf: false, position: 8 });
    expect(pointsPaid).toBe(0); // no Grand Prix points for an endless run
  });

  it('is not finished when the player quits, however far ahead the car is', () => {
    const session = new RaceSession({ bus: new EventBus(), pbStore: new PersonalBestStore(null) });
    const competitors = [{ id: 'player', isPlayer: true, s: 500 }, ...CONFIG.AI_RIVALS.map((r) => ({ id: r.id, isPlayer: false, s: 0 }))];
    session.attach({ grid: { competitors, finishRace: () => [] } });
    for (const countdown of [true, false]) { // during the start lights and on the road
      session.configure({ modeId: GameModeId.OVERDRIVE_ENDLESS, countdown });
      session.begin();
      session.afterStep(STEP, 1);
      const result = session.abandon({ quit: true });
      expect(result).toMatchObject({ dnf: true, finished: false, position: 0 });
      expect(new CareerState('QUIT').applyRaceResult(buildRaceResultFromSession(result))).toMatchObject({ dnf: true, position: 0 });
    }
  });

  it('keeps the win when the player quits after the finish line', () => {
    const session = new RaceSession({ bus: new EventBus(), pbStore: new PersonalBestStore(null) });
    session.configure({ modeId: GameModeId.TIME_TRIAL, laps: 1, countdown: false });
    session.begin();
    for (let s = 0; s < 2410; s += 2) session.afterStep(STEP, s);
    expect(session.abandon({ quit: true })).toMatchObject({ dnf: false, finished: true, position: 1 });
  });

  it('main.js reports leaving to the hangar as a quit and a crash as an end', () => {
    const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    const handler = (from) => main.slice(main.indexOf(from), main.indexOf('raceSession.abandon(', main.indexOf(from)) + 40);
    expect(handler('eventBus.on(Events.PLAYER_DEATH')).toContain('raceSession.abandon();');
    expect(handler('// State Transitions')).toContain('raceSession.abandon({ quit: true });');
  });
});
