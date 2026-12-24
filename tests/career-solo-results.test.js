/** Career result of events without a full finish: crashes, quits and beaten bosses. */
import { describe, it, expect, beforeEach } from 'vitest';
import { RaceSession } from '../src/race/raceSession.js';
import { PersonalBestStore } from '../src/race/personalBests.js';
import { EventBus, Events } from '../src/core/eventBus.js';
import { CareerState, buildRaceResultFromSession } from '../src/career/careerState.js';
import { getEventById } from '../src/career/championshipCalendar.js';
import { GameModeId, CONFIG } from '../src/config/constants.js';

const { STEP } = CONFIG.PHYSICS;
const GAUNTLET = 'singularity-6';
const TIME_TRIAL = 'rookie-2';

let bus;
let session;

beforeEach(() => {
  bus = new EventBus();
  session = new RaceSession({ bus, pbStore: new PersonalBestStore(null) });
});

function start(eventId) {
  const { modeId, laps } = getEventById(eventId);
  session.configure({ modeId, laps, eventId, countdown: false });
  session.begin();
}

function drive(metres) {
  for (let s = 0; s < metres && session.isActive; s += 2) session.afterStep(STEP, s);
}

/** What the career makes of a race result. */
function applied(eventId, result) {
  const event = getEventById(eventId);
  const career = new CareerState('SOLO');
  career.leagueIndex = event.leagueIndex;
  career.eventIndex = event.eventIndex;
  // the event's own circuit, which the session gets from main.js as an index
  return career.applyRaceResult({ ...buildRaceResultFromSession(result), circuitId: event.circuitId });
}

describe('Boss Gauntlet event', () => {
  it('is not finished after a crash, but keeps the damage that was done', () => {
    start(GAUNTLET);
    drive(500);
    bus.emit(Events.BOSS_DAMAGED, 70, 'core');
    bus.emit(Events.BOSS_DEFEATED, {});
    const result = session.abandon();
    expect(result).toMatchObject({ dnf: true, finished: false, position: 0, bossDamage: 70, bossesDefeated: 1 });
    expect(applied(GAUNTLET, result)).toMatchObject({ countedAsEvent: true, dnf: true, pointsEarned: 0, eventCredits: 0 });
  });

  it('is not finished when the player quits during the start lights', () => {
    session.configure({ modeId: GameModeId.BOSS_GAUNTLET, eventId: GAUNTLET });
    session.begin();
    expect(session.holdsPhysics).toBe(true);
    expect(applied(GAUNTLET, session.abandon({ quit: true }))).toMatchObject({ countedAsEvent: true, dnf: true, position: 0, eventCredits: 0 });
  });

  it('is won when all bosses are beaten, also if the car crashes right after', () => {
    start(GAUNTLET);
    drive(500);
    for (let i = 0; i < 4; i++) bus.emit(Events.BOSS_DEFEATED, {});
    const result = session.abandon();
    expect(result).toMatchObject({ dnf: false, finished: true, position: 1 });
    expect(applied(GAUNTLET, result)).toMatchObject({ countedAsEvent: true, dnf: false, position: 1, pointsEarned: 25 });
  });
});

describe('Time Trial event', () => {
  it('is not finished after a crash', () => {
    start(TIME_TRIAL);
    drive(3000); // in the second of two laps
    expect(applied(TIME_TRIAL, session.abandon())).toMatchObject({ countedAsEvent: true, dnf: true, position: 0, pointsEarned: 0, eventCredits: 0 });
  });

  it('counts when both laps are driven', () => {
    start(TIME_TRIAL);
    drive(5200);
    expect(session.result).toMatchObject({ finished: true, modeId: GameModeId.TIME_TRIAL });
    expect(applied(TIME_TRIAL, session.result)).toMatchObject({ dnf: false, position: 1 });
  });
});
