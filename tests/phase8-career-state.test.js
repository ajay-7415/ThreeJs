/**
 * Phase 8 (Expansion Phase 1) — Career state: race results, season flow,
 * serialisation and repair of untrusted save data.
 */

import { describe, it, expect } from 'vitest';
import { CareerState, CAREER_SAVE_VERSION, normalizeRaceResult, buildRaceResultFromSession, PLAYER_ID } from '../src/career/careerState.js';
import { LEAGUES, EVENTS_PER_LEAGUE, GRID_SIZE, RIVAL_IDS, pointsForPosition, eventPayout } from '../src/career/championshipCalendar.js';
import { CONTRACT_TUNING } from '../src/career/sponsorContracts.js';
import { getDailyChallenges } from '../src/career/challenges.js';
import { startingUnlocks, nodeIdForShip, nodeIdForWeapon } from '../src/career/unlockTree.js';
import { SeededRNG } from '../src/core/rng.js';
import { GameModeId } from '../src/config/constants.js';

const NOW = Date.UTC(2026, 11, 10, 12);

/** Result for the career's current event. */
function resultFor(state, position, extra = {}) {
  const ev = state.currentEvent;
  return { eventId: ev.id, circuitId: ev.circuitId, modeId: ev.modeId, position, laps: ev.laps, ...extra };
}

/** Play out the rest of the season finishing at `position` every time. */
function finishSeason(state, position) {
  let last = null;
  const league = state.leagueIndex;
  while (state.leagueIndex === league && last?.seasonEnd == null) {
    last = state.applyRaceResult(resultFor(state, position), NOW);
  }
  return last;
}

/** Give a career every licence at gold. */
function licenceAll(state) {
  for (const id of ['steer', 'boost', 'drift', 'air', 'weapons']) {
    state.recordLicenceResult({ testId: id, passed: true, medal: 'gold', metric: 1, reasons: [], details: {} });
  }
}

describe('New career', () => {
  it('starts at the first rookie event with starting unlocks', () => {
    const s = new CareerState('my-seed');
    expect(s.seed).toBe('MY-SEED');
    expect(s.currentEvent.id).toBe('rookie-1');
    expect(s.unlocks.sort()).toEqual(startingUnlocks().sort());
    expect(s.unlockedShipIds()).toEqual([0, 1, 2]);
    expect(s.getPlayerStanding().points).toBe(0);
    expect(new CareerState('bad seed!').seed).toBe('CAREER');
  });
});

describe('Applying race results', () => {
  it('scores a calendar event and moves to the next one', () => {
    const s = new CareerState('A');
    const ev = s.currentEvent;
    const sum = s.applyRaceResult(resultFor(s, 2), NOW);
    expect(sum.countedAsEvent).toBe(true);
    expect(sum.position).toBe(2);
    expect(sum.pointsEarned).toBe(pointsForPosition(2));
    expect(sum.eventCredits).toBe(eventPayout(ev, 2));
    expect(s.eventIndex).toBe(1);
    expect(s.seasonResults[0].finishOrder).toHaveLength(GRID_SIZE);
    expect(s.seasonResults[0].finishOrder[1]).toBe(PLAYER_ID);
    expect(s.stats).toMatchObject({ races: 1, wins: 0, podiums: 1 });
  });

  it('uses a complete reported finish order as the truth', () => {
    const s = new CareerState('A');
    const order = [...RIVAL_IDS.slice(0, 4), PLAYER_ID, ...RIVAL_IDS.slice(4)];
    const sum = s.applyRaceResult(resultFor(s, 1, { finishOrder: order, fastestLapId: PLAYER_ID }), NOW);
    expect(sum.position).toBe(5);
    expect(sum.pointsEarned).toBe(pointsForPosition(5) + 1);
  });

  it('treats a race that does not match the current event as a free race', () => {
    const s = new CareerState('A');
    const wrongMode = s.applyRaceResult(resultFor(s, 1, { modeId: GameModeId.BOSS_GAUNTLET }), NOW);
    const noEvent = s.applyRaceResult({ circuitId: 'neo_tokyo', modeId: 'GRAND_PRIX', position: 1 }, NOW);
    for (const sum of [wrongMode, noEvent]) {
      expect(sum.countedAsEvent).toBe(false);
      expect(sum.pointsEarned).toBe(0);
      expect(sum.eventCredits).toBe(0);
    }
    expect(s.eventIndex).toBe(0);
    expect(s.stats.races).toBe(2);
  });

  it('counts a DNF as a finished event with no points', () => {
    const s = new CareerState('A');
    const sum = s.applyRaceResult(resultFor(s, 3, { dnf: true }), NOW);
    expect(sum).toMatchObject({ countedAsEvent: true, dnf: true, position: 0, pointsEarned: 0, eventCredits: 0 });
    expect(s.seasonResults[0].finishOrder).not.toContain(PLAYER_ID);
    expect(s.eventIndex).toBe(1);
  });

  it('raises grudges from rams and produces post-race radio', () => {
    const s = new CareerState('A');
    const sum = s.applyRaceResult(resultFor(s, 4, { ramsByRival: { ai_04: 3 }, overtakesByRival: { ai_01: 2 } }), NOW);
    expect(s.grudges.ai_04).toBeGreaterThan(30);
    expect(sum.grudgeDeltas.ai_04).toBeGreaterThan(0);
    expect(sum.comms.find((c) => c.rivalId === 'ai_04').context).toBe('post_rammed');
    expect(s.rivalAggression().ai_04).toBeGreaterThanOrEqual(s.rivalAggression().ai_08);
    expect(s.preRaceComms()[0].rivalId).toBe('ai_04');
  });

  it('settles signed contracts and enforces the contract limit', () => {
    const s = new CareerState('A');
    const offers = s.getContractOffers();
    expect(s.acceptContract(offers[0].id).ok).toBe(true);
    expect(s.acceptContract(offers[0].id)).toEqual({ ok: false, reason: 'already signed' });
    expect(s.acceptContract('fake')).toEqual({ ok: false, reason: 'no such offer' });
    expect(s.acceptContract(offers[1].id).ok).toBe(true);
    expect(s.acceptContract(offers[2].id)).toEqual({ ok: false, reason: 'contract limit reached' });
    expect(s.activeContracts).toHaveLength(CONTRACT_TUNING.MAX_ACTIVE_CONTRACTS);
    expect(s.declineContract(offers[1].id)).toBe(true);

    const sum = s.applyRaceResult(resultFor(s, 1, { nearMisses: 999, cleanLaps: 2, overtakes: 99, bossDamage: 999 }), NOW);
    expect(sum.contractResults).toHaveLength(1);
    expect(sum.contractResults[0].met).toBe(true);
    expect(sum.contractCredits).toBeGreaterThan(0);
    expect(s.activeContracts).toEqual([]);
    expect(sum.creditsEarned).toBe(sum.eventCredits + sum.contractCredits + sum.challengeCredits + sum.trophyCredits);
  });

  it('pays daily challenges once', () => {
    const s = new CareerState('A');
    const big = { position: 1, nearMisses: 500, cleanLaps: 50, overtakes: 500, bossDamage: 5000 };
    const first = s.applyRaceResult(resultFor(s, 1, big), NOW);
    expect(first.challengesCompleted.length).toBeGreaterThan(0);
    expect(first.challengeCredits).toBe(first.challengesCompleted.reduce((a, c) => a + c.reward, 0));
    const second = s.applyRaceResult(resultFor(s, 1, big), NOW);
    for (const c of first.challengesCompleted) expect(second.challengesCompleted).not.toContainEqual(c);
    const daily = getDailyChallenges(NOW);
    const status = s.getChallengeStatus(NOW);
    expect(status.slice(0, daily.length).map((x) => x.challenge)).toEqual(daily);
  });
});

describe('Season flow', () => {
  it('promotes after a top-3 season and pays the title trophy', () => {
    const s = new CareerState('A');
    const end = finishSeason(s, 1);
    expect(end.seasonEnd.promotion).toMatchObject({ promoted: true, champion: true, nextLeagueIndex: 1 });
    expect(end.trophyCredits).toBe(LEAGUES[0].trophyReward);
    expect(s).toMatchObject({ leagueIndex: 1, eventIndex: 0, season: 2 });
    expect(s.seasonResults).toEqual([]);
    expect(s.history).toEqual([{ leagueId: 'rookie', season: 1, position: 1, points: EVENTS_PER_LEAGUE * 25, promoted: true }]);
  });

  it('repeats the league after a poor season with fresh offers', () => {
    const s = new CareerState('A');
    const offersBefore = s.getContractOffers();
    const end = finishSeason(s, 8);
    expect(end.seasonEnd.promotion.promoted).toBe(false);
    expect(end.trophyCredits).toBe(0);
    expect(s).toMatchObject({ leagueIndex: 0, eventIndex: 0, season: 2 });
    expect(s.getContractOffers()).not.toEqual(offersBefore);
  });

  it('runs a whole career to completion and opens circuits on the way', () => {
    const s = new CareerState('A');
    licenceAll(s);
    for (let league = 0; league < LEAGUES.length; league++) finishSeason(s, 1);
    expect(s.careerComplete).toBe(true);
    expect(s.leagueIndex).toBe(LEAGUES.length - 1);
    expect(s.unlockedCircuitIds()).toHaveLength(8);
    expect(s.history.map((h) => h.leagueId)).toEqual(LEAGUES.map((l) => l.id));
  });

  it('fills the field for solo modes deterministically', () => {
    const a = new CareerState('SOLO');
    const b = new CareerState('SOLO');
    a.applyRaceResult(resultFor(a, 1), NOW);
    b.applyRaceResult(resultFor(b, 1), NOW);
    expect(a.currentEvent.modeId).toBe(GameModeId.TIME_TRIAL);
    const ra = a.applyRaceResult(resultFor(a, 6), NOW);
    b.applyRaceResult(resultFor(b, 6), NOW);
    expect(ra.position).toBe(6);
    expect(a.seasonResults).toEqual(b.seasonResults);
  });
});

describe('Licences and unlocks', () => {
  it('keeps the best licence medal and ignores failed tests', () => {
    const s = new CareerState();
    expect(s.recordLicenceResult({ testId: 'drift', passed: true, medal: 'silver' }).improved).toBe(true);
    expect(s.recordLicenceResult({ testId: 'drift', passed: true, medal: 'bronze' })).toMatchObject({ improved: false, medal: 'silver' });
    expect(s.recordLicenceResult({ testId: 'drift', passed: false, medal: 'gold' }).improved).toBe(false);
    expect(s.recordLicenceResult({ testId: 'warp', passed: true, medal: 'gold' }).improved).toBe(false);
    expect(s.recordLicenceResult(null).improved).toBe(false);
    expect(s.licences).toEqual({ drift: 'silver' });
  });

  it('unlocks cars against the wallet passed in', () => {
    const s = new CareerState();
    finishSeason(s, 1);
    expect(s.whyLocked('car:valkyrie_zero', 100).map((r) => r.code)).toEqual(['CREDITS']);
    const res = s.unlock('car:valkyrie_zero', 1000);
    expect(res).toMatchObject({ ok: true, cost: 600 });
    expect(s.unlockedShipIds()).toContain(3);
    expect(s.canUnlock('car:valkyrie_zero', 1000)).toBe(false);
  });
});

describe('Serialisation', () => {
  it('round-trips through JSON without repairs', () => {
    const s = new CareerState('ROUND');
    licenceAll(s);
    finishSeason(s, 2);
    s.applyRaceResult(resultFor(s, 3, { ramsByRival: { ai_06: 2 }, nearMisses: 40 }), NOW);
    s.acceptContract(s.getContractOffers()[0].id);
    s.unlock('car:valkyrie_zero', 5000);
    const json = JSON.parse(JSON.stringify(s));
    expect(json.version).toBe(CAREER_SAVE_VERSION);
    const back = CareerState.fromJSON(json, NOW);
    expect(back.repairs).toEqual([]);
    expect(back.toJSON()).toEqual(s.toJSON());
    expect(back.getStandings()).toEqual(s.getStandings());
    expect(back.activeContracts).toEqual(s.activeContracts);
  });

  it('never throws on garbage and returns a playable career', () => {
    const junk = [null, undefined, 0, 42, 'save', true, [], [1, 2], () => 1, new Date(), { version: 'x' }, { leagueIndex: {}, unlocks: 'all' }];
    for (const raw of junk) {
      const s = CareerState.fromJSON(raw, NOW);
      expect(s).toBeInstanceOf(CareerState);
      expect(s.currentEvent.id).toBe('rookie-1');
      expect(() => s.applyRaceResult(resultFor(s, 1), NOW)).not.toThrow();
    }
    expect(CareerState.fromJSON(null).repairs).toHaveLength(1);
    expect(CareerState.fromJSON({ version: { toString: 1 } }).repairs[0]).toContain('version object');
  });

  it('repairs tampered progress', () => {
    const raw = {
      version: CAREER_SAVE_VERSION,
      seed: 'T',
      season: 1,
      leagueIndex: 3,
      eventIndex: 5,
      careerComplete: true,
      seasonResults: [{ eventId: 'rookie-1', finishOrder: ['ai_01', PLAYER_ID] }],
      history: [],
      grudges: { ai_01: 1e9, ai_02: -4, intruder: 50 },
      activeContracts: ['rookie-1:fake:TOP_N', { id: 'x', payout: 1e9 }],
      unlocks: ['car:seraphim_omega', 'weapon:phase_lance', 'circuit:omega_singularity', 'nonsense'],
      licences: { steer: 'gold', air: 'diamond', hacking: 'gold' },
      challengeProgress: { 'daily-20261210-0': 1e9, 'daily-19990101-0': 2 },
      stats: { races: 3, wins: 50, podiums: -2, creditsEarned: 'lots' }
    };
    const s = CareerState.fromJSON(raw, NOW);
    expect(s.leagueIndex).toBe(0);
    expect(s.careerComplete).toBe(false);
    expect(s.eventIndex).toBe(0);
    expect(s.seasonResults).toEqual([]);
    expect(s.grudges.ai_01).toBe(100);
    expect(s.grudges.ai_02).toBe(0);
    expect(s.grudges).not.toHaveProperty('intruder');
    expect(s.activeContracts).toEqual([]);
    expect(s.unlocks).not.toContain('car:seraphim_omega');
    expect(s.unlocks).not.toContain('circuit:omega_singularity');
    expect(s.licences).toEqual({ steer: 'gold' });
    const daily0 = getDailyChallenges(NOW)[0];
    expect(s.challengeProgress).toEqual({ [daily0.id]: daily0.target });
    expect(s.stats).toEqual({ races: 3, wins: 3, podiums: 0, creditsEarned: 0 });
    expect(s.repairs.length).toBeGreaterThan(3);
  });

  it('keeps league progress that the history supports', () => {
    const raw = {
      leagueIndex: 2,
      history: [
        { leagueId: 'rookie', season: 1, position: 2, points: 100, promoted: true },
        { leagueId: 'neon', season: 2, position: 3, points: 90, promoted: true },
        { leagueId: 'atlantis', position: 1, promoted: true }
      ],
      licences: { drift: 'bronze' },
      unlocks: ['car:kitsune_driftr', 'car:spectre_phantom']
    };
    const s = CareerState.fromJSON(raw, NOW);
    expect(s.leagueIndex).toBe(2);
    expect(s.history).toHaveLength(2);
    expect(s.unlocks).toContain('car:kitsune_driftr');
    expect(s.unlocks).not.toContain('car:spectre_phantom'); // needs car:valkyrie_zero first
    expect(s.unlockedCircuitIds()).toContain('cryo_vault');
  });

  it('does not let a crafted save pollute Object.prototype', () => {
    const raw = JSON.parse('{"__proto__":{"polluted":true},"grudges":{"__proto__":{"polluted":true}},"licences":{"__proto__":{"x":1}},"challengeProgress":{"__proto__":{"y":1}}}');
    const s = CareerState.fromJSON(raw, NOW);
    expect({}.polluted).toBe(undefined);
    expect(s.toJSON().grudges.polluted).toBe(undefined);
  });

  it('survives fuzzed saves and is idempotent after one repair', () => {
    const rng = new SeededRNG();
    rng.setSeed('FUZZ');
    const valid = JSON.parse(JSON.stringify(new CareerState('F')));
    const junkValue = () => rng.pick([null, -1, 1e12, NaN, 'x', [], {}, true, [null, 'ai_01'], { a: 1 }, 3, 'rookie-1']);
    for (let i = 0; i < 300; i++) {
      const raw = JSON.parse(JSON.stringify(valid));
      for (const key of Object.keys(raw)) if (rng.chance(0.4)) raw[key] = junkValue();
      const s = CareerState.fromJSON(raw, NOW);
      const again = CareerState.fromJSON(JSON.parse(JSON.stringify(s)), NOW);
      expect(again.repairs).toEqual([]);
      expect(again.toJSON()).toEqual(s.toJSON());
    }
  });
});

describe('Race result normalisation', () => {
  it('sanitises every field', () => {
    const r = normalizeRaceResult({
      position: 40,
      nearMisses: -3,
      cleanLaps: 2.7,
      ramsByRival: { ai_01: 2, ghost: 5, ai_02: 'x' },
      overtakesByRival: { ai_03: 4 },
      overtakes: 1,
      finishOrder: ['ai_01', 'ai_01', 'nobody', 7, PLAYER_ID],
      fastestLapId: 'nobody',
      bestLapSec: -5,
      shipId: 99
    });
    expect(r.position).toBe(GRID_SIZE);
    expect(r.dnf).toBe(false);
    expect(r.nearMisses).toBe(0);
    expect(r.cleanLaps).toBe(2);
    expect(r.ramsByRival).toEqual({ ai_01: 2 });
    expect(r.rams).toBe(2);
    expect(r.overtakes).toBe(4);
    expect(r.finishOrder).toEqual(['ai_01', PLAYER_ID]);
    expect(r.fastestLapId).toBe(null);
    expect(r.bestLapSec).toBe(null);
    expect(r.shipId).toBe(-1);
    expect(normalizeRaceResult(null)).toMatchObject({ position: 0, dnf: true, eventId: '' });
  });
});

describe('Race session adapter', () => {
  it('maps a session snapshot onto RaceResult', () => {
    const order = [...RIVAL_IDS.slice(0, 2), PLAYER_ID, ...RIVAL_IDS.slice(2)];
    const r = buildRaceResultFromSession({
      eventId: 'rookie-1',
      circuitId: 'neo_tokyo',
      modeId: GameModeId.GRAND_PRIX,
      position: 3,
      finishOrder: order,
      finishMs: 101500,
      lapTimesMs: [52000, 49500],
      nearMisses: 7,
      cleanLaps: 1,
      bossDamage: 0,
      rams: { ai_04: 2 },
      overtakes: { ai_01: 1, ai_02: 3 },
      dnf: false
    });
    expect(r).toMatchObject({
      eventId: 'rookie-1',
      position: 3,
      timeSec: 101.5,
      laps: 2,
      bestLapSec: 49.5,
      nearMisses: 7,
      rams: 2,
      ramsByRival: { ai_04: 2 },
      overtakes: 4,
      finishOrder: order
    });
    const s = new CareerState('SNAP');
    expect(s.applyRaceResult(r, NOW).pointsEarned).toBe(pointsForPosition(3));
  });

  it('tolerates garbage snapshots', () => {
    expect(buildRaceResultFromSession(null)).toMatchObject({ dnf: true, laps: 0, bestLapSec: null });
    expect(buildRaceResultFromSession({ lapTimesMs: 'x', finishMs: 'y', rams: 4 })).toMatchObject({ laps: 0, timeSec: 0, rams: 0 });
  });
});

describe('Owned unlocks', () => {
  it('keeps garage-owned items even when career progress would not allow them', () => {
    const owned = [nodeIdForShip(7), nodeIdForWeapon('PHASE_LANCE'), 'nonsense'];
    const s = CareerState.fromJSON({ unlocks: [] }, NOW, { owned });
    expect(s.unlockedShipIds()).toContain(7);
    expect(s.unlockedWeaponIds()).toContain('PHASE_LANCE');
    expect(s.unlocks).not.toContain('nonsense');
    expect(CareerState.fromJSON('junk', NOW, { owned }).unlockedShipIds()).toContain(7);
    const round = CareerState.fromJSON(JSON.parse(JSON.stringify(s)), NOW, { owned });
    expect(round.repairs).toEqual([]);
    expect(nodeIdForShip(99)).toBe(null);
    expect(nodeIdForWeapon('NOPE')).toBe(null);
  });
});
