/** Position and score that a run reports at its end. */
import { describe, it, expect } from 'vitest';
import { RaceSession } from '../src/race/raceSession.js';
import { PersonalBestStore } from '../src/race/personalBests.js';
import { EventBus } from '../src/core/eventBus.js';
import { buildRaceResultFromSession } from '../src/career/careerState.js';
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

  it('does not report the unsorted grid when quitting during the start lights', () => {
    const session = new RaceSession({ bus: new EventBus(), pbStore: new PersonalBestStore(null) });
    session.attach({ grid: { competitors: [{ id: 'player', isPlayer: true, s: -75 }, { id: 'ai_01', s: -15 }], finishRace: () => [] } });
    session.configure({ modeId: GameModeId.OVERDRIVE_ENDLESS });
    session.begin();
    expect(session.abandon()).toMatchObject({ position: 2, finishOrder: ['ai_01', 'player'] });
  });
});
