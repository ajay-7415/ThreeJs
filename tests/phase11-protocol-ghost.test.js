/**
 * Expansion Phase 3b — leaderboard wire protocol and ghost envelope.
 */

import { describe, it, expect } from 'vitest';
import {
  PROTOCOL_VERSION, MessageType, LIMITS, validateSubmitRun, validateLeaderboardQuery, validateGhostFetch,
  checkRunPackage, checkDeviceId, isoWeekKey, errorBody, boardKey
} from '../shared/protocol.js';
import { makeGhost, validateGhost, ghostMatchesRace, GHOST_FORMAT } from '../shared/ghost.js';

const SETUP = { simVersion: 1, circuitIndex: 2, laps: 1, shipIndex: 0, wingId: 'stock_gt', shieldsLevel: 1, overdriveLevel: 1 };
const RUN = { setup: SETUP, tape: 'Q0RUUAEAAAA', finishMs: 41234 };
const DEVICE = 'dev_ABCDEFGHIJKLMNOP';
const submit = (over = {}) => ({ v: PROTOCOL_VERSION, type: MessageType.SUBMIT_RUN, deviceId: DEVICE, name: 'NEON', run: RUN, ...over });

describe('validateSubmitRun', () => {
  it('accepts a well-formed submission and copies only known fields', () => {
    const res = validateSubmitRun({ ...submit({ checkpoints: [{ t: 0, s: 0, extra: 1 }] }), sneaky: true });
    expect(res.ok).toBe(true);
    expect(res.value).toEqual({ ...submit(), checkpoints: [{ t: 0, s: 0 }] });
    expect(res.value.sneaky).toBeUndefined();
  });

  it.each([
    ['not an object', 'x'],
    ['wrong version', submit({ v: 2 })],
    ['wrong type', submit({ type: 'ghost-fetch' })],
    ['short device id', submit({ deviceId: 'abc' })],
    ['device id with spaces', submit({ deviceId: 'a b c d e f g h i j k l' })],
    ['huge name', submit({ name: 'x'.repeat(200) })],
    ['missing run', submit({ run: null })],
    ['bad tape chars', submit({ run: { ...RUN, tape: 'abc def' } })],
    ['oversized tape', submit({ run: { ...RUN, tape: 'A'.repeat(LIMITS.TAPE_MAX_CHARS + 1) } })],
    ['zero finish', submit({ run: { ...RUN, finishMs: 0 } })],
    ['fractional finish', submit({ run: { ...RUN, finishMs: 1.5 } })],
    ['bad laps', submit({ run: { ...RUN, setup: { ...SETUP, laps: 11 } } })],
    ['bad wing', submit({ run: { ...RUN, setup: { ...SETUP, wingId: '../etc' } } })],
    ['too many checkpoints', submit({ checkpoints: Array.from({ length: LIMITS.CHECKPOINTS_MAX + 1 }, () => ({ t: 0, s: 0 })) })],
    ['bad checkpoint', submit({ checkpoints: [{ t: 'x', s: 0 }] })]
  ])('rejects %s', (_label, body) => {
    const res = validateSubmitRun(body);
    expect(res.ok).toBe(false);
    expect(typeof res.error).toBe('string');
  });
});

describe('validateLeaderboardQuery', () => {
  const NOW = Date.UTC(2026, 11, 10);

  it('fills defaults and parses URL-style strings', () => {
    expect(validateLeaderboardQuery({ circuitId: 'neo_tokyo' }, NOW).value).toMatchObject({
      circuitId: 'neo_tokyo', modeId: 'TIME_TRIAL', laps: 1, period: 'all', week: '2026-W50', limit: 10, deviceId: null
    });
    expect(validateLeaderboardQuery({ circuitId: 'neo_tokyo', laps: '3', limit: '25', period: 'week', week: '2026-W01', deviceId: DEVICE }, NOW).value)
      .toMatchObject({ laps: 3, limit: 25, period: 'week', week: '2026-W01', deviceId: DEVICE });
  });

  it.each([
    { circuitId: 'Neo Tokyo' },
    { circuitId: '' },
    { circuitId: 'x'.repeat(41) },
    { circuitId: 'neo_tokyo', modeId: 'GRAND_PRIX' },
    { circuitId: 'neo_tokyo', limit: '999' },
    { circuitId: 'neo_tokyo', laps: '0' },
    { circuitId: 'neo_tokyo', period: 'month' },
    { circuitId: 'neo_tokyo', week: '2026-50' },
    { circuitId: 'neo_tokyo', deviceId: 'short' },
    { circuitId: 'neo_tokyo', v: '7' }
  ])('rejects %o', (q) => {
    expect(validateLeaderboardQuery(q, NOW).ok).toBe(false);
  });
});

describe('small validators', () => {
  it('validates ghost fetches, device ids and run packages', () => {
    expect(validateGhostFetch({ entryId: '42' }).value.entryId).toBe(42);
    expect(validateGhostFetch({ entryId: '0' }).ok).toBe(false);
    expect(validateGhostFetch({ entryId: '4e2' }).ok).toBe(false);
    expect(checkDeviceId('x'.repeat(65)).ok).toBe(false);
    expect(checkRunPackage(RUN).ok).toBe(true);
  });

  it('computes ISO weeks across year boundaries', () => {
    expect(isoWeekKey(Date.UTC(2026, 11, 10))).toBe('2026-W50');
    expect(isoWeekKey(Date.UTC(2021, 0, 3))).toBe('2020-W53');
    expect(isoWeekKey(Date.UTC(2024, 11, 30))).toBe('2025-W01');
    expect(isoWeekKey(Date.UTC(2026, 0, 5))).toBe('2026-W02');
  });

  it('bounds error bodies and builds board keys', () => {
    const e = errorBody('RUN_REJECTED', 'x'.repeat(999), Array.from({ length: 30 }, () => 'r'));
    expect(e.error.message).toHaveLength(300);
    expect(e.error.reasons).toHaveLength(10);
    expect(boardKey('neo_tokyo', 'TIME_TRIAL', 2)).toBe('neo_tokyo|TIME_TRIAL|2');
  });
});

describe('ghost envelope', () => {
  it('wraps a run and round-trips through JSON', () => {
    const g = makeGhost(RUN, { name: 'NEON RIDER', createdAt: 5, source: 'leaderboard', entryId: 9, timeMs: 41200 });
    expect(g).toMatchObject({ format: GHOST_FORMAT, v: 1, name: 'NEON RIDER', source: 'leaderboard', entryId: 9, timeMs: 41200 });
    const back = validateGhost(JSON.parse(JSON.stringify(g)));
    expect(back.ok).toBe(true);
    expect(back.value).toEqual(g);
    expect(makeGhost(RUN).timeMs).toBe(RUN.finishMs);
    expect(makeGhost(RUN).source).toBe('pb');
  });

  it('rejects anything that is not a valid ghost', () => {
    const g = makeGhost(RUN, { name: 'A', createdAt: 1 });
    expect(validateGhost(null).ok).toBe(false);
    expect(validateGhost({ ...g, format: 'other' }).ok).toBe(false);
    expect(validateGhost({ ...g, v: 9 }).ok).toBe(false);
    expect(validateGhost({ ...g, run: { ...RUN, tape: '' } }).ok).toBe(false);
    expect(validateGhost({ ...g, name: 'x'.repeat(40) }).ok).toBe(false);
    expect(validateGhost({ ...g, createdAt: 'now' }).ok).toBe(false);
    expect(validateGhost({ ...g, timeMs: -4 }).ok).toBe(false);
  });

  it('matches only a Time Trial on the same circuit and lap count', () => {
    const g = makeGhost(RUN);
    expect(ghostMatchesRace(g, { modeId: 'TIME_TRIAL', circuitIndex: 2, laps: 1 })).toBe(true);
    expect(ghostMatchesRace(g, { modeId: 'TIME_TRIAL', circuitIndex: 2, laps: 2 })).toBe(false);
    expect(ghostMatchesRace(g, { modeId: 'TIME_TRIAL', circuitIndex: 1, laps: 1 })).toBe(false);
    expect(ghostMatchesRace(g, { modeId: 'GRAND_PRIX', circuitIndex: 2, laps: 1 })).toBe(false);
    expect(ghostMatchesRace(g, { modeId: 'TIME_TRIAL', circuitIndex: 2, laps: 1, customTrack: { id: 'x' } })).toBe(false);
    expect(ghostMatchesRace(null, { modeId: 'TIME_TRIAL', circuitIndex: 2, laps: 1 })).toBe(false);
  });
});
