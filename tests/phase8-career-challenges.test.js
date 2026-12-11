/**
 * Phase 8 (Expansion Phase 1) — Daily and weekly challenges seeded from the UTC date.
 */

import { describe, it, expect } from 'vitest';
import {
  getDailyChallenges,
  getWeeklyChallenges,
  getActiveChallenges,
  getChallengeById,
  utcDayKey,
  utcWeekKey,
  dailySeedString,
  challengeExpiryFromId,
  isChallengeExpired,
  isChallengeComplete,
  challengeIncrement,
  applyRaceToChallenges,
  sanitizeChallengeProgress
} from '../src/career/challenges.js';
import { SeededRNG } from '../src/core/rng.js';
import { LEAGUES } from '../src/career/championshipCalendar.js';

const DAY = Date.UTC(2026, 11, 10, 15, 30); // Thu 10 Dec 2026, 15:30 UTC

describe('Period keys', () => {
  it('formats UTC days and ISO weeks', () => {
    expect(utcDayKey(DAY)).toBe('20261210');
    expect(utcDayKey(Date.UTC(2026, 11, 10, 23, 59, 59))).toBe('20261210');
    expect(utcWeekKey(DAY)).toBe('2026W50');
    // ISO edge cases: 1 Jan 2027 is a Friday in 2026-W53; 31 Dec 2024 is in 2025-W01.
    expect(utcWeekKey(Date.UTC(2027, 0, 1))).toBe('2026W53');
    expect(utcWeekKey(Date.UTC(2024, 11, 31))).toBe('2025W01');
    expect(() => utcDayKey('not a date')).toThrow(RangeError);
  });

  it('uses the same daily seed format as SeededRNG', () => {
    const rng = new SeededRNG();
    expect(dailySeedString(Date.now())).toBe(rng.getDailySeedString());
  });
});

describe('Deterministic challenge sets', () => {
  it('gives every player the same daily set for a UTC date', () => {
    const a = getDailyChallenges(DAY);
    const b = getDailyChallenges(new Date(Date.UTC(2026, 11, 10, 0, 0, 1)));
    expect(a).toEqual(b);
    expect(a).toHaveLength(3);
    expect(a.map((c) => c.id)).toEqual(['daily-20261210-0', 'daily-20261210-1', 'daily-20261210-2']);
    expect(new Set(a.map((c) => c.kind)).size).toBe(3);
    // Pinned set for 10 Dec 2026: changing the generator changes every player's challenges.
    expect(a.map((c) => [c.kind, c.target, c.circuitId, c.reward])).toEqual([
      ['PODIUMS', 3, null, 450],
      ['OVERTAKES', 12, null, 240],
      ['RACES_ON_CIRCUIT', 3, 'crimson_forge', 240]
    ]);
    expect(a.every((c) => c.expiresAt === Date.UTC(2026, 11, 11))).toBe(true);
  });

  it('changes the set from day to day', () => {
    const sets = new Set();
    for (let d = 0; d < 10; d++) {
      sets.add(JSON.stringify(getDailyChallenges(Date.UTC(2026, 11, 1 + d)).map((c) => [c.kind, c.target])));
    }
    expect(sets.size).toBeGreaterThan(5);
  });

  it('keeps the weekly set for the whole ISO week', () => {
    const monday = getWeeklyChallenges(Date.UTC(2026, 11, 7));
    const sunday = getWeeklyChallenges(Date.UTC(2026, 11, 13, 23, 59));
    expect(monday).toEqual(sunday);
    expect(getWeeklyChallenges(Date.UTC(2026, 11, 14))).not.toEqual(monday);
    expect(monday[0].id.startsWith('weekly-2026W50-')).toBe(true);
  });

  it('only asks for circuits every career starts with', () => {
    const rookie = new Set(LEAGUES[0].events.map((e) => e.circuitId));
    for (let d = 0; d < 120; d++) {
      for (const c of getActiveChallenges(Date.UTC(2026, 0, 1 + d))) {
        if (c.circuitId) expect(rookie.has(c.circuitId)).toBe(true);
        expect(c.target).toBeGreaterThan(0);
        expect(c.reward).toBeGreaterThan(0);
        expect(c.description).not.toMatch(/undefined|null/);
      }
    }
  });

  it('regenerates a challenge from its id and rejects fakes', () => {
    const [first] = getWeeklyChallenges(DAY);
    expect(getChallengeById(first.id)).toEqual(first);
    expect(getChallengeById('daily-20261310-0')).toBe(null); // month 13
    expect(getChallengeById('daily-2026W50-0')).toBe(null);
    expect(getChallengeById('weekly-2026W60-0')).toBe(null);
    expect(getChallengeById('daily-20261210-7')).toBe(null);
    expect(getChallengeById(42)).toBe(null);
  });
});

describe('Expiry', () => {
  it('expires at the next UTC midnight (daily) or Monday (weekly)', () => {
    const [daily] = getDailyChallenges(DAY);
    const [weekly] = getWeeklyChallenges(DAY);
    expect(daily.expiresAt).toBe(Date.UTC(2026, 11, 11));
    expect(weekly.expiresAt).toBe(Date.UTC(2026, 11, 14));
    expect(isChallengeExpired(daily, Date.UTC(2026, 11, 10, 23, 59))).toBe(false);
    expect(isChallengeExpired(daily, Date.UTC(2026, 11, 11))).toBe(true);
    expect(challengeExpiryFromId(weekly.id)).toBe(weekly.expiresAt);
    expect(challengeExpiryFromId('garbage')).toBe(null);
  });
});

describe('Completion', () => {
  const make = (kind, target, extra = {}) => ({ id: 'daily-20261210-0', period: 'daily', periodKey: '20261210', kind, target, circuitId: null, modeId: null, reward: 100, expiresAt: Date.UTC(2026, 11, 11), description: '', ...extra });

  it('counts what each kind measures', () => {
    expect(challengeIncrement(make('NEAR_MISSES', 10), { nearMisses: 4 })).toBe(4);
    expect(challengeIncrement(make('PODIUMS', 1), { position: 3 })).toBe(1);
    expect(challengeIncrement(make('PODIUMS', 1), { position: 4 })).toBe(0);
    expect(challengeIncrement(make('WINS', 1), { position: 1, dnf: true })).toBe(0);
    expect(challengeIncrement(make('RACES_ON_CIRCUIT', 2, { circuitId: 'neo_tokyo' }), { position: 9, circuitId: 'neo_tokyo' })).toBe(1);
    expect(challengeIncrement(make('RACES_IN_MODE', 2, { modeId: 'TIME_TRIAL' }), { position: 2, modeId: 'GRAND_PRIX' })).toBe(0);
    expect(challengeIncrement(make('OVERTAKES', 2), null)).toBe(0);
  });

  it('accumulates over races, reports completion once and caps progress', () => {
    const set = getDailyChallenges(DAY);
    const huge = { position: 1, nearMisses: 999, cleanLaps: 999, overtakes: 999, bossDamage: 9999, circuitId: set.find((c) => c.circuitId)?.circuitId, modeId: set.find((c) => c.modeId)?.modeId };
    const first = applyRaceToChallenges(set, {}, huge, DAY);
    expect(first.completed.length).toBeGreaterThan(0);
    for (const c of first.completed) {
      expect(first.progress[c.id]).toBe(c.target);
      expect(isChallengeComplete(c, first.progress[c.id])).toBe(true);
    }
    const second = applyRaceToChallenges(set, first.progress, huge, DAY);
    for (const c of first.completed) expect(second.completed).not.toContain(c);
  });

  it('ignores races after expiry', () => {
    const set = getDailyChallenges(DAY);
    const res = applyRaceToChallenges(set, {}, { position: 1, nearMisses: 50, overtakes: 50, cleanLaps: 50 }, Date.UTC(2026, 11, 12));
    expect(res.progress).toEqual({});
    expect(res.completed).toEqual([]);
  });

  it('sanitises untrusted progress', () => {
    const [c] = getDailyChallenges(DAY);
    const raw = JSON.parse(`{"__proto__": {"polluted": 1}, "${c.id}": 1e9, "daily-20200101-0": 3, "junk": 4, "daily-20261210-1": "x"}`);
    const clean = sanitizeChallengeProgress(raw, DAY);
    expect(clean).toEqual({ [c.id]: c.target });
    expect({}.polluted).toBe(undefined);
    expect(sanitizeChallengeProgress(null, DAY)).toEqual({});
    expect(sanitizeChallengeProgress([1, 2], DAY)).toEqual({});
  });
});
