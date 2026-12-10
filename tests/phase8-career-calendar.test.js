/**
 * Phase 8 (Expansion Phase 1) — Championship calendar: data, points, standings,
 * tie-breaks and promotion.
 */

import { describe, it, expect } from 'vitest';
import {
  LEAGUES,
  LEAGUE_COUNT,
  EVENTS_PER_LEAGUE,
  GRID_DRIVER_IDS,
  GRID_SIZE,
  RIVAL_IDS,
  validateCalendar,
  pointsForPosition,
  computeStandings,
  evaluatePromotion,
  simulateFieldOrder,
  checkEventEntry,
  eventPayout,
  getEvent,
  getEventById,
  firstLeagueByCircuit,
  shipRating
} from '../src/career/championshipCalendar.js';
import { CONFIG, GameModeId } from '../src/config/constants.js';
import { GAME_MODE_SPECS } from '../src/modes/gameModes.js';
import { PLAYER_ID } from '../src/career/careerUtil.js';

/** Order with the player at `pos` and rivals in id order. */
function orderWithPlayerAt(pos) {
  const order = [...RIVAL_IDS];
  order.splice(pos - 1, 0, PLAYER_ID);
  return order;
}

describe('Calendar data', () => {
  it('has 4 leagues of 6 events that reference real circuits, modes and cups', () => {
    expect(validateCalendar()).toEqual({ ok: true, errors: [] });
    expect(LEAGUE_COUNT).toBe(4);
    for (const league of LEAGUES) expect(league.events).toHaveLength(EVENTS_PER_LEAGUE);
    expect(LEAGUES.slice(1).map((l) => l.cupId)).toEqual(CONFIG.CHAMPIONSHIP_CUPS.map((c) => c.id));
    expect(LEAGUES[1].name).toBe(CONFIG.CHAMPIONSHIP_CUPS[0].name);
    expect(LEAGUES[3].trophyReward).toBe(CONFIG.CHAMPIONSHIP_CUPS[2].trophyReward);
  });

  it('builds leagues 1-3 from their cup circuits', () => {
    LEAGUES.slice(1).forEach((league, i) => {
      const cupCircuitIds = CONFIG.CHAMPIONSHIP_CUPS[i].circuits.map((idx) => CONFIG.PROGRESSION.SECTOR_PALETTES[idx].id);
      for (const ev of league.events) expect(cupCircuitIds).toContain(ev.circuitId);
    });
  });

  it('follows the difficulty arc: AI skill climbs between leagues, breather before the finale', () => {
    const finales = LEAGUES.map((l) => l.events[5].aiSkillScale);
    for (let i = 1; i < finales.length; i++) expect(finales[i]).toBeGreaterThan(finales[i - 1]);
    for (const league of LEAGUES) {
      expect(league.events[4].breather).toBe(true);
      expect(league.events[5].arcPhase).toBe('overdrive');
    }
  });

  it('uses laps only for lap-based modes', () => {
    for (const league of LEAGUES) {
      for (const ev of league.events) {
        expect(ev.laps > 0).toBe(GAME_MODE_SPECS[ev.modeId].hasLaps);
        if (ev.modeId === GameModeId.OVERDRIVE_ENDLESS) expect(ev.sectors).toBeGreaterThan(0);
      }
    }
  });

  it('looks events up by id and position', () => {
    expect(getEvent(0, 0).id).toBe('rookie-1');
    expect(getEventById('singularity-6')).toBe(LEAGUES[3].events[5]);
    expect(getEvent(9, 0)).toBe(null);
    expect(getEventById('nope')).toBe(null);
    expect(firstLeagueByCircuit().neo_tokyo).toBe(0);
    expect(firstLeagueByCircuit().omega_singularity).toBe(3);
  });

  it('pays credits by position and league', () => {
    const rookieGp = getEvent(0, 0);
    expect(eventPayout(rookieGp, 1)).toBeGreaterThan(eventPayout(rookieGp, 2));
    expect(eventPayout(rookieGp, 0)).toBe(0);
    expect(eventPayout(rookieGp, 13)).toBe(0);
    expect(eventPayout(getEvent(3, 1), 1)).toBeGreaterThan(eventPayout(rookieGp, 1));
  });

  it('checks licences and car rating for entry', () => {
    const ev = LEAGUES[2].events[5]; // needs air licence and an 85+ car
    expect(checkEventEntry(ev, { licences: {}, shipId: 2 }).reasons).toHaveLength(2);
    expect(shipRating(3)).toBeGreaterThanOrEqual(85);
    expect(checkEventEntry(ev, { licences: { air: 'bronze' }, shipId: 3 })).toEqual({ ok: true, reasons: [] });
    expect(checkEventEntry(getEvent(0, 0), {})).toEqual({ ok: true, reasons: [] });
  });
});

describe('Points and standings', () => {
  it('awards the existing grand prix points table', () => {
    expect(pointsForPosition(1)).toBe(25);
    expect(pointsForPosition(10)).toBe(1);
    expect(pointsForPosition(12)).toBe(0);
    expect(pointsForPosition(0)).toBe(0);
    expect(pointsForPosition(1.5)).toBe(0);
  });

  it('sums points across a season', () => {
    const outcomes = [
      { eventId: 'rookie-1', finishOrder: orderWithPlayerAt(1) },
      { eventId: 'rookie-2', finishOrder: orderWithPlayerAt(3) }
    ];
    const table = computeStandings(outcomes);
    expect(table).toHaveLength(GRID_SIZE);
    const me = table.find((r) => r.driverId === PLAYER_ID);
    expect(me.points).toBe(25 + 15);
    expect(me.wins).toBe(1);
    expect(me.podiums).toBe(2);
    expect(table.map((r) => r.rank)).toEqual(Array.from({ length: GRID_SIZE }, (_, i) => i + 1));
  });

  it('adds the fastest-lap point only to scoring drivers', () => {
    const order = orderWithPlayerAt(12);
    const withFl = computeStandings([{ eventId: 'x', finishOrder: order, fastestLapId: PLAYER_ID }]);
    expect(withFl.find((r) => r.driverId === PLAYER_ID).points).toBe(0);
    const winner = order[0];
    const withWinnerFl = computeStandings([{ eventId: 'x', finishOrder: order, fastestLapId: winner }]);
    expect(withWinnerFl[0]).toMatchObject({ driverId: winner, points: 26 });
  });

  it('breaks ties by countback, then the latest finish, then id', () => {
    const [a, b, c] = ['ai_01', 'ai_02', 'ai_03'];
    // a: P1 + P11 = 25, b: P3 + P5 = 25. Countback: a has a win.
    const drivers = [a, b, c];
    const outcomes = [
      { eventId: 'e1', finishOrder: [a, 'f1', b, 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', c] },
      { eventId: 'e2', finishOrder: ['f1', 'f2', 'f3', 'f4', b, 'f5', 'f6', 'f7', 'f8', 'f9', a, c] }
    ];
    const t = computeStandings(outcomes, drivers);
    expect(t.find((r) => r.driverId === a).points).toBe(25);
    expect(t.find((r) => r.driverId === b).points).toBe(25);
    expect(t[0].driverId).toBe(a);

    // Identical results except the order in the last race -> latest finish decides.
    const swap = [
      { eventId: 'e1', finishOrder: [b, a] },
      { eventId: 'e2', finishOrder: [a, b] }
    ];
    expect(computeStandings(swap, [a, b])[0].driverId).toBe(a);

    // Nothing to separate them -> id order.
    expect(computeStandings([], [b, a]).map((r) => r.driverId)).toEqual([a, b]);
  });

  it('ignores unknown and duplicate ids in a finish order', () => {
    const t = computeStandings([{ eventId: 'x', finishOrder: ['ghost', PLAYER_ID, PLAYER_ID] }]);
    expect(t.find((r) => r.driverId === PLAYER_ID).points).toBe(18);
  });
});

describe('Promotion', () => {
  const seasonWithPlayerAt = (pos) =>
    computeStandings(Array.from({ length: 6 }, (_, i) => ({ eventId: `e${i}`, finishOrder: orderWithPlayerAt(pos) })));

  it('promotes the top three out of leagues 0-2', () => {
    expect(evaluatePromotion(seasonWithPlayerAt(3), 0)).toMatchObject({ position: 3, promoted: true, nextLeagueIndex: 1 });
    expect(evaluatePromotion(seasonWithPlayerAt(4), 1)).toMatchObject({ promoted: false, nextLeagueIndex: 1 });
  });

  it('needs P1 in the final league to complete the career', () => {
    expect(evaluatePromotion(seasonWithPlayerAt(2), 3)).toMatchObject({ promoted: false, careerComplete: false });
    expect(evaluatePromotion(seasonWithPlayerAt(1), 3)).toMatchObject({ champion: true, careerComplete: true, nextLeagueIndex: 3 });
  });
});

describe('Field order simulation', () => {
  it('is deterministic, complete and places the player as asked', () => {
    const ev = getEvent(0, 1);
    const a = simulateFieldOrder(ev, 4, 'SEED-A');
    expect(simulateFieldOrder(ev, 4, 'SEED-A')).toEqual(a);
    expect(a).toHaveLength(GRID_SIZE);
    expect(new Set(a)).toEqual(new Set(GRID_DRIVER_IDS));
    expect(a.indexOf(PLAYER_ID)).toBe(3);
    const dnf = simulateFieldOrder(ev, 0, 'SEED-A');
    expect(dnf).toHaveLength(GRID_SIZE - 1);
    expect(dnf).not.toContain(PLAYER_ID);
  });
});
