/**
 * Expansion Phase 3 — race session: countdown, laps, sector deltas, finish, stats, tape.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  RaceSession, RacePhase, normalizeRaceConfig, COUNTDOWN_SECONDS, FINISH_HOLD_SECONDS, PLAYER_ID
} from '../src/race/raceSession.js';
import { PersonalBestStore, PB_STORAGE_KEY } from '../src/race/personalBests.js';
import { EventBus, Events } from '../src/core/eventBus.js';
import { GameModeId, CONFIG } from '../src/config/constants.js';
import { RaceEvent } from '../shared/raceRules.js';
import { InputTape } from '../shared/inputTape.js';

const STEP = CONFIG.PHYSICS.STEP;
const LAP = CONFIG.PROGRESSION.LAP_LENGTH_METERS;

class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
}

function makeSession(opts = {}) {
  const bus = new EventBus();
  const storage = opts.storage || new MemoryStorage();
  const session = new RaceSession({ bus, pbStore: new PersonalBestStore(storage) });
  const log = [];
  for (const ev of [Events.RACE_COUNTDOWN, Events.LAP_COMPLETED, Events.SECTOR_SPLIT_TIME,
    Events.FINAL_LAP_TRIGGER, Events.RACE_RESULT, Events.RACE_SESSION_START]) {
    bus.on(ev, (...args) => log.push([ev, ...args]));
  }
  return { bus, session, log, storage };
}

/** Drive the session at constant speed until it is DONE (or a step limit). */
function drive(session, speed, maxSteps = 60 * 600) {
  let s = 0;
  const input = { steer: 0.5, boost: true, brake: false, pitchUp: false, pitchDown: false };
  for (let i = 0; i < maxSteps && session.phase !== RacePhase.DONE; i++) {
    if (session.holdsPhysics) { session.tickCountdown(STEP); continue; }
    session.captureInput(input);
    s += speed * STEP;
    session.afterStep(STEP, s);
  }
  return s;
}

describe('normalizeRaceConfig', () => {
  it('fills defaults and clamps', () => {
    expect(normalizeRaceConfig()).toMatchObject({ modeId: GameModeId.GRAND_PRIX, circuitIndex: 0, laps: 3, eventId: '' });
    expect(normalizeRaceConfig({ modeId: 'NOPE', circuitIndex: 99, laps: 99 })).toMatchObject({ modeId: GameModeId.GRAND_PRIX, circuitIndex: 0, laps: 10 });
    expect(normalizeRaceConfig({ modeId: GameModeId.OVERDRIVE_ENDLESS, laps: 5 }).laps).toBe(0);
    expect(normalizeRaceConfig({ modeId: GameModeId.TIME_TRIAL, laps: 0 }).laps).toBe(1);
  });
});

describe('RaceSession', () => {
  let ctx;
  beforeEach(() => { ctx = makeSession(); });

  it('counts down 3-2-1-GO while holding physics', () => {
    const { session, log } = ctx;
    session.configure({ modeId: GameModeId.TIME_TRIAL, circuitIndex: 1, laps: 1 });
    session.begin({ shipIndex: 0 });
    expect(session.phase).toBe(RacePhase.COUNTDOWN);
    expect(session.holdsPhysics).toBe(true);
    // inputs pass straight through during the countdown (nothing recorded)
    const raw = { steer: 0.123, boost: false, brake: false };
    expect(session.captureInput(raw)).toBe(raw);
    for (let t = 0; t < COUNTDOWN_SECONDS + 0.1; t += STEP) session.tickCountdown(STEP);
    const counts = log.filter((e) => e[0] === Events.RACE_COUNTDOWN).map((e) => e[1]);
    expect(counts).toEqual([3, 2, 1, 0]);
    expect(session.phase).toBe(RacePhase.RACING);
    expect(session.tape.length).toBe(0);
  });

  it('runs a full Time Trial: laps, splits, finish hold, result', () => {
    const { session, log } = ctx;
    session.configure({ modeId: GameModeId.TIME_TRIAL, circuitIndex: 2, laps: 2 });
    let completed = null;
    session.onComplete = (r) => { completed = r; };
    session.begin({ shipIndex: 1, wingId: 'stock_gt', shieldsLevel: 1, overdriveLevel: 1 });
    drive(session, 80);

    expect(session.phase).toBe(RacePhase.DONE);
    expect(completed).toBe(session.result);
    const r = session.result;
    expect(r.finished).toBe(true);
    expect(r.dnf).toBe(false);
    expect(r.position).toBe(1);
    expect(r.lapTimesMs).toHaveLength(2);
    expect(r.lapTimesMs.reduce((a, b) => a + b, 0)).toBe(r.finishMs);
    expect(r.sectorTimesMs).toHaveLength(6);
    expect(Math.abs(r.finishMs - (2 * LAP / 80) * 1000)).toBeLessThanOrEqual(1);
    expect(r.verifiable).toBe(true);
    expect(r.shipId).toBe(CONFIG.SHIPS[1].id);
    expect(r.finishOrder).toBeUndefined();

    const laps = log.filter((e) => e[0] === Events.LAP_COMPLETED);
    expect(laps.map((e) => e[1])).toEqual([1, 2]);
    expect(laps[0][3]).toBe(true); // first lap ever is a personal best
    expect(log.some((e) => e[0] === Events.FINAL_LAP_TRIGGER && e[1] === 2)).toBe(true);
    expect(log.filter((e) => e[0] === Events.SECTOR_SPLIT_TIME)).toHaveLength(6);
    expect(log.filter((e) => e[0] === Events.RACE_RESULT)).toHaveLength(1);

    // The tape stops at the finish line and is exportable for verification
    const exported = session.exportRun();
    expect(exported.finishMs).toBe(r.finishMs);
    const tape = InputTape.fromBase64Url(exported.tape);
    expect(tape.length).toBe(session.tape.length);
    expect(tape.length).toBeLessThanOrEqual(Math.ceil((2 * LAP / 80) / STEP) + 1);
  });

  it('holds the finish for a moment before completing', () => {
    const { session } = ctx;
    session.configure({ modeId: GameModeId.TIME_TRIAL, circuitIndex: 0, laps: 1, countdown: false });
    session.begin();
    let s = 0;
    let ev = 0;
    while (!(ev & RaceEvent.FINISH)) { s += 100 * STEP; ev = session.afterStep(STEP, s); }
    expect(session.phase).toBe(RacePhase.FINISHING);
    const holdSteps = Math.ceil(FINISH_HOLD_SECONDS / STEP);
    for (let i = 0; i < holdSteps - 2; i++) session.afterStep(STEP, (s += 100 * STEP));
    expect(session.phase).toBe(RacePhase.FINISHING);
    for (let i = 0; i < 4; i++) session.afterStep(STEP, (s += 100 * STEP));
    expect(session.phase).toBe(RacePhase.DONE);
  });

  it('reports sector deltas against the stored personal best', () => {
    const { session, log, storage } = ctx;
    session.configure({ modeId: GameModeId.TIME_TRIAL, circuitIndex: 3, laps: 1, countdown: false });
    session.begin();
    drive(session, 60);
    // First run: no reference -> delta NaN
    const first = log.filter((e) => e[0] === Events.SECTOR_SPLIT_TIME);
    expect(first.every((e) => Number.isNaN(e[3]))).toBe(true);
    expect(storage.getItem(PB_STORAGE_KEY)).toContain('"lapMs"');

    // A faster second run is ahead at every split
    log.length = 0;
    session.begin();
    drive(session, 75);
    const second = log.filter((e) => e[0] === Events.SECTOR_SPLIT_TIME);
    expect(second).toHaveLength(3);
    expect(second.every((e) => e[3] < 0)).toBe(true);
    expect(session.result.newPersonalBest).toBe(true);

    // A slower third run is behind and does not replace the best
    log.length = 0;
    session.begin();
    drive(session, 50);
    expect(log.filter((e) => e[0] === Events.SECTOR_SPLIT_TIME).every((e) => e[3] > 0)).toBe(true);
    expect(session.result.newPersonalBest).toBe(false);
    expect(session.result.personalBestMs).toBeLessThan(session.result.bestLapMs);
  });

  it('saves the best lap of a finished race only', () => {
    const { session, storage } = ctx;
    session.configure({ modeId: GameModeId.GRAND_PRIX, laps: 2, countdown: false });
    session.begin();
    for (let i = 0; i < Math.ceil((LAP + 50) / (100 * STEP)); i++) session.afterStep(STEP, i * 100 * STEP);
    const wrecked = session.abandon();
    expect(wrecked.lapTimesMs).toHaveLength(1);
    expect(wrecked).toMatchObject({ dnf: true, newPersonalBest: false, personalBestMs: 0 });
    expect(storage.getItem(PB_STORAGE_KEY)).toBeNull();

    session.begin();
    drive(session, 80); // slower than the lap that did not count
    expect(session.result).toMatchObject({ finished: true, newPersonalBest: true, personalBestMs: session.result.bestLapMs });
  });

  it('abandoning a lap race reports a DNF; endless runs are not DNFs', () => {
    const { session } = ctx;
    session.configure({ modeId: GameModeId.GRAND_PRIX, laps: 3, countdown: false });
    session.begin();
    session.afterStep(STEP, 10);
    const dnf = session.abandon();
    expect(dnf.dnf).toBe(true);
    expect(dnf.position).toBe(0);
    expect(session.abandon()).toBeNull(); // idempotent

    session.configure({ modeId: GameModeId.OVERDRIVE_ENDLESS, countdown: false });
    session.begin();
    for (let i = 0; i < 120; i++) session.afterStep(STEP, i);
    const endless = session.abandon();
    expect(endless.dnf).toBe(false);
    expect(endless.elapsedMs).toBe(2000);
  });

  it('collects career stats: near misses, clean laps, rams (debounced), boss damage', () => {
    const { session, bus } = ctx;
    session.configure({ modeId: GameModeId.TIME_TRIAL, laps: 3, countdown: false });
    session.begin();
    let s = 0;
    const adv = (metres) => { const n = Math.round(metres / (100 * STEP)); for (let i = 0; i < n; i++) session.afterStep(STEP, (s += 100 * STEP)); };

    bus.emit(Events.GRAZE_TRIGGER);
    bus.emit(Events.GRAZE_TRIGGER);
    adv(LAP + 10); // lap 1 clean
    bus.emit(Events.COLLISION, 'RIVAL_BUMPER', 'r1');
    bus.emit(Events.COLLISION, 'RIVAL_BUMPER', 'r1'); // same contact
    adv(200);
    bus.emit(Events.COLLISION, 'RIVAL_BUMPER', 'r1'); // new contact later
    bus.emit(Events.BOSS_DAMAGED, 7, 'core');
    bus.emit(Events.BOSS_DAMAGED, -3, 'core'); // ignored
    adv(LAP); // lap 2 dirty
    adv(LAP); // lap 3 clean -> finish
    const r = session.snapshot();
    expect(r.nearMisses).toBe(2);
    expect(r.rams).toEqual({ r1: 2 });
    expect(r.bossDamage).toBe(7);
    expect(r.cleanLaps).toBe(2);

    // listeners are released after the session ends
    while (session.phase !== RacePhase.DONE) session.afterStep(STEP, (s += 1));
    bus.emit(Events.GRAZE_TRIGGER);
    expect(session.result.nearMisses).toBe(2);
    expect(bus.events.get(Events.GRAZE_TRIGGER)?.length || 0).toBe(0);
  });

  it('classifies a Grand Prix from the grid and counts per-rival overtakes', () => {
    const { session, bus } = ctx;
    const competitors = [
      { id: 'a', isPlayer: false },
      { id: PLAYER_ID, isPlayer: true },
      { id: 'b', isPlayer: false }
    ];
    let finishCalls = 0;
    const recorded = [];
    session.attach({
      grid: { competitors, finishRace: () => { finishCalls++; return [{ rank: 1 }]; } },
      save: { recordCircuitLapTime: (id, sec) => { recorded.push([id, sec]); return true; } }
    });
    session.configure({ modeId: GameModeId.GRAND_PRIX, laps: 1, countdown: false, eventId: 'L1_E2' });
    session.begin();
    bus.emit(Events.GRAND_PRIX_STANDINGS, competitors);
    // player passes 'a'
    competitors.splice(0, 2, { id: PLAYER_ID, isPlayer: true }, { id: 'a', isPlayer: false });
    bus.emit(Events.GRAND_PRIX_STANDINGS, competitors);
    drive(session, 90);
    const r = session.result;
    expect(r.position).toBe(1);
    expect(r.finishOrder).toEqual([PLAYER_ID, 'a', 'b']);
    expect(r.overtakes).toEqual({ a: 1 });
    expect(r.eventId).toBe('L1_E2');
    expect(r.verifiable).toBe(false); // only Time Trials are leaderboard-verifiable
    expect(finishCalls).toBe(1);
    expect(recorded).toHaveLength(1);
    expect(recorded[0][1]).toBeCloseTo(r.bestLapMs / 1000, 6);
  });
});

describe('PersonalBestStore', () => {
  it('survives corrupt and tampered storage', () => {
    const storage = new MemoryStorage();
    storage.setItem(PB_STORAGE_KEY, '{not json');
    expect(new PersonalBestStore(storage).entries.size).toBe(0);
    storage.setItem(PB_STORAGE_KEY, JSON.stringify({ version: 1, entries: {
      'TIME_TRIAL:neo_tokyo': { lapMs: 30000, sectorsMs: [10000, 10000, 10000] },
      'TIME_TRIAL:bad_sum': { lapMs: 30000, sectorsMs: [1, 2, 3] },
      'TIME_TRIAL:neg': { lapMs: -5, sectorsMs: [] }
    } }));
    const store = new PersonalBestStore(storage);
    expect(store.get('TIME_TRIAL', 'neo_tokyo').lapMs).toBe(30000);
    expect(store.get('TIME_TRIAL', 'bad_sum')).toBeNull();
    expect(store.get('TIME_TRIAL', 'neg')).toBeNull();
  });

  it('works without storage', () => {
    const store = new PersonalBestStore(null);
    expect(store.submit('M', 'c', { lapMs: 1000, sectorsMs: [500, 500] })).toBe(true);
    expect(store.submit('M', 'c', { lapMs: 1200, sectorsMs: [600, 600] })).toBe(false);
    expect(store.get('M', 'c').lapMs).toBe(1000);
  });
});

describe('fastest lap of the race', () => {
  function gp(rivalSpeed) {
    const { session } = makeSession();
    const rival = { id: 'r9', isPlayer: false, s: -15 };
    const player = { id: PLAYER_ID, isPlayer: true, s: 0 };
    const competitors = [player, rival];
    session.attach({ grid: { competitors, finishRace: () => [] } });
    session.configure({ modeId: GameModeId.GRAND_PRIX, laps: 2, countdown: false });
    session.begin();
    let s = 0;
    while (session.phase !== RacePhase.DONE) {
      s += 80 * STEP;
      rival.s += rivalSpeed * STEP;
      player.s = s;
      session.afterStep(STEP, s);
    }
    return session.result;
  }

  it('credits the player when nobody lapped faster', () => {
    expect(gp(60).fastestLapId).toBe(PLAYER_ID);
  });

  it('credits a rival with a faster full lap (their run-up to the line does not count)', () => {
    expect(gp(90).fastestLapId).toBe('r9');
  });

  it('is null in solo modes', () => {
    const { session } = makeSession();
    session.configure({ modeId: GameModeId.TIME_TRIAL, laps: 1, countdown: false });
    session.begin();
    drive(session, 100);
    expect(session.result.fastestLapId).toBeNull();
  });
});
