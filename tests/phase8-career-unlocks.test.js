/**
 * Phase 8 (Expansion Phase 1) — Unlock tree: graph validation, gating and unlocking.
 */

import { describe, it, expect } from 'vitest';
import {
  UNLOCK_NODES,
  validateUnlockGraph,
  startingUnlocks,
  getUnlockNode,
  canUnlock,
  whyLocked,
  unlock,
  freeUnlocksAvailable,
  requirementsMetIgnoringCredits
} from '../src/career/unlockTree.js';
import { LEAGUES, shipRating } from '../src/career/championshipCalendar.js';
import { CONFIG } from '../src/config/constants.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';
import { DEFAULT_SAVE } from '../src/core/save.js';

const ctx = (over = {}) => ({ leagueIndex: 0, credits: 0, licences: {}, unlocked: startingUnlocks(), ...over });
const node = (id, requires = {}) => ({
  id,
  kind: 'circuit',
  refId: 'neo_tokyo',
  name: id,
  requires: { league: 0, credits: 0, licences: [], nodes: [], ...requires }
});

describe('Unlock graph validation', () => {
  it('accepts the shipped graph', () => {
    expect(validateUnlockGraph()).toEqual({ ok: true, errors: [], cycles: [], unreachable: [] });
  });

  it('covers every car, circuit and weapon exactly once', () => {
    const ids = UNLOCK_NODES.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(UNLOCK_NODES.filter((n) => n.kind === 'car')).toHaveLength(CONFIG.SHIPS.length);
    expect(UNLOCK_NODES.filter((n) => n.kind === 'circuit')).toHaveLength(CIRCUIT_REGISTRY.length);
    expect(UNLOCK_NODES.filter((n) => n.kind === 'weapon')).toHaveLength(Object.keys(CONFIG.WEAPONS).length);
  });

  it('detects cycles', () => {
    const bad = [node('a', { nodes: ['b'] }), node('b', { nodes: ['c'] }), node('c', { nodes: ['a'] }), node('d')];
    const res = validateUnlockGraph(bad);
    expect(res.ok).toBe(false);
    expect(res.cycles).toHaveLength(1);
    expect(res.cycles[0][0]).toBe(res.cycles[0][res.cycles[0].length - 1]);
    expect(res.unreachable.sort()).toEqual(['a', 'b', 'c']);
  });

  it('detects unreachable nodes and bad references', () => {
    const bad = [
      node('root'),
      node('needs-missing', { nodes: ['nowhere'] }),
      node('needs-bad-licence', { licences: ['teleport'] }),
      node('too-far', { league: 9 }),
      node('after-too-far', { nodes: ['too-far'] }),
      { ...node('bad-ref'), refId: 'atlantis' }
    ];
    const res = validateUnlockGraph(bad);
    expect(res.ok).toBe(false);
    expect(res.unreachable.sort()).toEqual(['after-too-far', 'needs-bad-licence', 'needs-missing', 'too-far']);
    expect(res.errors.some((e) => e.includes('unknown prerequisite nowhere'))).toBe(true);
    expect(res.errors.some((e) => e.includes('unknown licence teleport'))).toBe(true);
    expect(res.errors.some((e) => e.includes('league 9 out of range'))).toBe(true);
    expect(res.errors.some((e) => e.includes('unknown circuit atlantis'))).toBe(true);
  });
});

describe('Gating', () => {
  it('starts with the free cars, default weapons and rookie circuits', () => {
    const start = startingUnlocks();
    const freeShips = start.filter((id) => id.startsWith('car:')).map((id) => getUnlockNode(id).refId);
    expect(freeShips).toEqual(DEFAULT_SAVE.unlockedShips);
    expect(start).toContain(`weapon:${DEFAULT_SAVE.loadout.primaryWeapon.toLowerCase()}`);
    expect(start).toContain(`weapon:${DEFAULT_SAVE.loadout.secondaryWeapon.toLowerCase()}`);
    const rookieCircuits = new Set(LEAGUES[0].events.map((e) => `circuit:${e.circuitId}`));
    expect(start.filter((id) => id.startsWith('circuit:')).sort()).toEqual([...rookieCircuits].sort());
  });

  it('never gates a calendar circuit behind a later league than the event', () => {
    for (const league of LEAGUES) {
      for (const ev of league.events) {
        expect(getUnlockNode(`circuit:${ev.circuitId}`).requires.league).toBeLessThanOrEqual(league.index);
      }
    }
  });

  it('lets every event be entered with a car unlockable by that league', () => {
    for (const league of LEAGUES) {
      const cars = UNLOCK_NODES.filter((n) => n.kind === 'car' && n.requires.league <= league.index);
      for (const ev of league.events) {
        expect(cars.some((c) => shipRating(c.refId) >= ev.requirements.minCarRating)).toBe(true);
      }
    }
  });

  it('explains every missing requirement', () => {
    const codes = whyLocked('car:seraphim_omega', ctx()).map((r) => r.code).sort();
    expect(codes).toEqual(['CREDITS', 'LEAGUE', 'LICENCE', 'LICENCE', 'PREREQ']);
    expect(whyLocked('car:apex_v12', ctx())).toMatchObject([{ code: 'ALREADY_UNLOCKED' }]);
    expect(whyLocked('car:nope', ctx())).toMatchObject([{ code: 'UNKNOWN' }]);
    for (const r of whyLocked('car:seraphim_omega', ctx())) expect(r.message.length).toBeGreaterThan(5);
  });

  it('unlocks when requirements and credits are met, and is pure', () => {
    const c = ctx({ leagueIndex: 1, credits: 1000 });
    expect(canUnlock('car:valkyrie_zero', c)).toBe(true);
    const res = unlock('car:valkyrie_zero', c);
    expect(res).toMatchObject({ ok: true, cost: 600, credits: 400 });
    expect(res.unlocked).toContain('car:valkyrie_zero');
    expect(c.unlocked).not.toContain('car:valkyrie_zero');
    const again = unlock('car:valkyrie_zero', { ...c, unlocked: res.unlocked, credits: res.credits });
    expect(again.ok).toBe(false);
    expect(unlock('car:valkyrie_zero', ctx({ leagueIndex: 1, credits: 10 }))).toMatchObject({ ok: false, credits: 10 });
  });

  it('tells price-only locks apart from progress locks', () => {
    expect(requirementsMetIgnoringCredits('car:valkyrie_zero', ctx({ leagueIndex: 1 }))).toBe(true);
    expect(requirementsMetIgnoringCredits('car:valkyrie_zero', ctx())).toBe(false);
  });

  it('opens free circuits as leagues are reached', () => {
    expect(freeUnlocksAvailable(ctx())).toEqual([]);
    const l2 = freeUnlocksAvailable(ctx({ leagueIndex: 2 }));
    expect(l2.sort()).toEqual(['circuit:cryo_vault', 'circuit:cyber_overdrive', 'circuit:quantum_matrix']);
  });

  it('tolerates a missing or junk context', () => {
    expect(canUnlock('car:valkyrie_zero', null)).toBe(false);
    expect(canUnlock('car:valkyrie_zero', { leagueIndex: 'x', credits: NaN, licences: 5, unlocked: 'y' })).toBe(false);
  });
});
