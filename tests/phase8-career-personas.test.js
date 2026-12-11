/**
 * Phase 8 (Expansion Phase 1) — Rival personas: grudges, aggression and comm lines.
 */

import { describe, it, expect } from 'vitest';
import {
  RIVAL_PERSONAS,
  ARCHETYPE_LINES,
  COMM_CONTEXTS,
  GRUDGE_TUNING,
  validatePersonas,
  createGrudgeMap,
  sanitizeGrudges,
  applyRaceToGrudges,
  effectiveAggression,
  getNemesis,
  preRaceContext,
  postRaceContext,
  pickCommLine,
  pickPreRaceLine,
  pickPostRaceLine
} from '../src/career/rivalPersonas.js';
import { CONFIG } from '../src/config/constants.js';
import { PLAYER_ID } from '../src/career/careerUtil.js';

describe('Persona data', () => {
  it('covers every existing rival and every comm context', () => {
    expect(validatePersonas()).toEqual({ ok: true, errors: [] });
    expect(RIVAL_PERSONAS.map((p) => p.rivalId)).toEqual(CONFIG.AI_RIVALS.map((r) => r.id));
  });

  it('keeps lines short and free of template leftovers', () => {
    const all = [
      ...Object.values(ARCHETYPE_LINES).flatMap((byCtx) => Object.values(byCtx).flat()),
      ...RIVAL_PERSONAS.flatMap((p) => Object.values(p.signature))
    ];
    for (const line of all) {
      expect(line.length).toBeGreaterThan(5);
      expect(line.length).toBeLessThanOrEqual(80);
      expect(line.replace('{circuit}', '')).not.toMatch(/[{}]/);
    }
  });
});

describe('Grudges', () => {
  it('rise when the player rams or overtakes a rival, scaled by temperament', () => {
    const start = createGrudgeMap();
    const { grudges, deltas } = applyRaceToGrudges(start, {
      ramsByRival: { ai_04: 2 },
      overtakesByRival: { ai_01: 3 },
      finishOrder: []
    });
    // ai_04 bruiser: temper 1.6 -> 2 * 12 * 1.6 = 38.4
    expect(grudges.ai_04).toBeCloseTo(38.4, 5);
    // ai_01 champion: pride 1.4 -> 3 * 3 * 1.4 = 12.6
    expect(grudges.ai_01).toBeCloseTo(12.6, 5);
    expect(deltas.ai_04).toBeCloseTo(38.4, 5);
    expect(grudges.ai_05).toBe(0);
  });

  it('decays by forgiveness each race and is relieved when the rival wins out', () => {
    const start = { ...createGrudgeMap(), ai_09: 50, ai_08: 50 };
    const order = ['ai_09', PLAYER_ID, 'ai_08'];
    const { grudges } = applyRaceToGrudges(start, { finishOrder: order });
    expect(grudges.ai_09).toBe(50 - 3 - GRUDGE_TUNING.RELIEF_WHEN_AHEAD);
    expect(grudges.ai_08).toBe(50 - 12);
  });

  it('is clamped to 0..100 and ignores junk', () => {
    const { grudges } = applyRaceToGrudges({ ai_04: 95 }, { ramsByRival: { ai_04: 50, ghost: 9, __proto__: 3 } });
    expect(grudges.ai_04).toBe(100);
    expect(grudges).not.toHaveProperty('ghost');
    expect(applyRaceToGrudges(null, null).grudges).toEqual(createGrudgeMap());
    expect(sanitizeGrudges({ ai_01: -5, ai_02: 'x', ai_03: 500, bad: 1 })).toMatchObject({ ai_01: 0, ai_02: 0, ai_03: 100 });
    expect(Object.keys(sanitizeGrudges('junk'))).toHaveLength(CONFIG.AI_RIVALS.length);
  });

  it('raises aggression with grudge, capped at 1', () => {
    const base = CONFIG.AI_RIVALS.find((r) => r.id === 'ai_06').aggression;
    expect(effectiveAggression('ai_06', 0)).toBe(base);
    expect(effectiveAggression('ai_06', 100)).toBeCloseTo(Math.min(1, base + 0.18), 5);
    expect(effectiveAggression('ai_04', 100)).toBe(1);
    expect(effectiveAggression('nobody', 50)).toBe(0);
  });

  it('names a nemesis only past the threshold', () => {
    expect(getNemesis({ ai_01: 69 })).toBe(null);
    expect(getNemesis({ ai_01: 70, ai_02: 85 })).toBe('ai_02');
  });
});

describe('Comm lines', () => {
  it('pick contexts from grudge level and race outcome', () => {
    expect(preRaceContext(10)).toBe('pre_race');
    expect(preRaceContext(40)).toBe('pre_race_heated');
    expect(preRaceContext(90)).toBe('pre_race_nemesis');
    const order = ['ai_01', PLAYER_ID, 'ai_02'];
    expect(postRaceContext('ai_01', { finishOrder: order })).toBe('post_ahead');
    expect(postRaceContext('ai_02', { finishOrder: order })).toBe('post_behind');
    expect(postRaceContext('ai_02', { finishOrder: order, ramsByRival: { ai_02: 1 } })).toBe('post_rammed');
    expect(postRaceContext('ai_02', { finishOrder: ['ai_02'] })).toBe('post_ahead'); // player DNF
  });

  it('are deterministic for a seed and vary across seeds', () => {
    const a = pickCommLine({ rivalId: 'ai_03', context: 'pre_race', seed: 'S1', circuitId: 'shibuya_rainstorm' });
    const b = pickCommLine({ rivalId: 'ai_03', context: 'pre_race', seed: 'S1', circuitId: 'shibuya_rainstorm' });
    expect(a).toEqual(b);
    expect(a).toMatchObject({ rivalId: 'ai_03', callsign: 'KITSUNE-9', context: 'pre_race' });
    const texts = new Set();
    for (let i = 0; i < 40; i++) texts.add(pickCommLine({ rivalId: 'ai_03', context: 'pre_race', seed: `S${i}` }).text);
    expect(texts.size).toBe(3); // 2 archetype lines + 1 signature
  });

  it('fill in the circuit name', () => {
    let found = null;
    for (let i = 0; i < 60 && !found; i++) {
      const line = pickCommLine({ rivalId: 'ai_05', context: 'pre_race', seed: `X${i}`, circuitId: 'cryo_vault' });
      if (line.text.includes('CRYO-VAULT TUNDRA')) found = line;
    }
    expect(found).not.toBe(null);
    expect(found.text).not.toContain('{circuit}');
  });

  it('wrap pre-race and post-race helpers and reject unknowns', () => {
    expect(pickPreRaceLine('ai_04', 80, 'S').context).toBe('pre_race_nemesis');
    expect(pickPostRaceLine('ai_04', { finishOrder: [PLAYER_ID, 'ai_04'] }, 'S').context).toBe('post_behind');
    expect(pickCommLine({ rivalId: 'nobody', context: 'pre_race', seed: 'S' })).toBe(null);
    expect(pickCommLine({ rivalId: 'ai_01', context: 'bogus', seed: 'S' })).toBe(null);
    for (const ctx of COMM_CONTEXTS) expect(pickCommLine({ rivalId: 'ai_11', context: ctx, seed: 'S' })).not.toBe(null);
  });
});
