/** Boss Gauntlet: four bosses in order, then the finish. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { RaceSession, RacePhase } from '../src/race/raceSession.js';
import { PersonalBestStore } from '../src/race/personalBests.js';
import { eventBus, Events } from '../src/core/eventBus.js';
import { bossManager, BossState } from '../src/entities/boss.js';
import { gameModeDirector, GAME_MODE_SPECS } from '../src/modes/gameModes.js';
import { progressionEngine } from '../src/systems/progression.js';
import { trackSpline } from '../src/math/spline3d.js';
import { GameModeId, CONFIG } from '../src/config/constants.js';

const { STEP } = CONFIG.PHYSICS;
const SPEED = 80;
const { bossOrder } = GAME_MODE_SPECS[GameModeId.BOSS_GAUNTLET];

let session;
let lapTimesSaved;
let spawned;
let s;
let off;

beforeEach(() => {
  trackSpline.clearCustomTrack();
  trackSpline.configureCircuit(0);
  lapTimesSaved = 0;
  spawned = [];
  off = eventBus.on(Events.BOSS_SPAWN, (boss) => spawned.push(boss.id));
  session = new RaceSession({ pbStore: new PersonalBestStore(null) });
  session.attach({ modes: gameModeDirector, save: { recordCircuitLapTime: () => { lapTimesSaved++; return true; } } });
});
afterEach(() => {
  off();
  session.reset();
  bossManager.reset();
  gameModeDirector.startSession(GameModeId.GRAND_PRIX);
  progressionEngine.configureForMode({ rotateCircuits: true, spawnBosses: true });
  progressionEngine.reset();
});

/** The same order as in main.js when a race starts. */
function start(modeId) {
  s = 0;
  progressionEngine.configureForMode({ rotateCircuits: false, spawnBosses: true });
  bossManager.reset();
  progressionEngine.reset();
  session.configure({ modeId, countdown: false });
  session.begin();
}

/** Drive on; with `fight`, every boss is shot down as soon as it can be hit. */
function drive(seconds, { fight = false } = {}) {
  for (let t = 0; t < seconds && session.isActive; t += STEP) {
    s += SPEED * STEP;
    session.afterStep(STEP, s);
    progressionEngine.update(STEP, SPEED, s);
    bossManager.update(STEP, 0, 0, -s);
    if (fight && bossManager.state === BossState.PHASE_1) {
      for (const part of ['left_gen', 'right_gen', 'core']) bossManager.takeDamage(part, 1000);
    }
  }
}

describe('Boss Gauntlet', () => {
  it('sends its four bosses in order and finishes after the last one', () => {
    let completed = null;
    session.onComplete = (result) => { completed = result; };
    start(GameModeId.BOSS_GAUNTLET);
    drive(120, { fight: true });

    expect(spawned).toEqual(bossOrder);
    expect(session.phase).toBe(RacePhase.DONE);
    expect(completed).toMatchObject({ finished: true, dnf: false, position: 1, bossesDefeated: 4 });
    expect(completed.finishMs).toBe(completed.elapsedMs);
    expect(completed.finishMs).toBeGreaterThan(0);
    expect(completed.lapTimesMs.length).toBeGreaterThan(0);
    expect(lapTimesSaved).toBe(0); // it is no lap race
  });

  it('waits with the next boss until the last one is beaten', () => {
    start(GameModeId.BOSS_GAUNTLET);
    drive(150); // 12 km
    expect(spawned).toEqual([bossOrder[0]]);
    expect(session.phase).toBe(RacePhase.RACING);
  });

  it('starts from the first boss again after a restart', () => {
    start(GameModeId.BOSS_GAUNTLET);
    drive(20, { fight: true });
    expect(spawned.length).toBeGreaterThan(1);
    spawned.length = 0;
    start(GameModeId.BOSS_GAUNTLET);
    drive(8);
    expect(spawned).toEqual([bossOrder[0]]);
  });

  it('leaves the bosses of an endless run where they were', () => {
    start(GameModeId.OVERDRIVE_ENDLESS);
    drive(39, { fight: true });
    expect(spawned).toHaveLength(0); // 3.12 km
    drive(161, { fight: true });
    expect(spawned).toHaveLength(2); // at 3.2 and 8.5 km
    expect(session.phase).toBe(RacePhase.RACING);
  });
});
