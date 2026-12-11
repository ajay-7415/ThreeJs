/**
 * Phase 8 (Expansion Phase 1c) — Career events tune the AI grid: skill scaled
 * by aiSkillScale, aggression from the career, seeded persona radio lines.
 * Quick Race and licence drills use the CONFIG.AI_RIVALS defaults.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { careerGridTuning, CareerRadio, scaledSkill, CAREER_AI_TUNING, CONTACT_CONTEXT } from '../src/ai/careerGridTuning.js';
import { GrandPrixGrid } from '../src/ai/grandPrixGrid.js';
import { commLinePool, RIVAL_PERSONAS } from '../src/career/rivalPersonas.js';
import { CareerState } from '../src/career/careerState.js';
import { CONFIG } from '../src/config/constants.js';
import { eventBus, Events } from '../src/core/eventBus.js';

const RIVAL_IDS = CONFIG.AI_RIVALS.map((r) => r.id);

function launchFor(career = new CareerState('GRID')) {
  const ev = career.currentEvent;
  return {
    kind: 'career-event',
    eventId: ev.id,
    circuitId: ev.circuitId,
    modeId: ev.modeId,
    laps: ev.laps,
    sectors: ev.sectors,
    aiSkillScale: ev.aiSkillScale,
    seed: `${career.seasonSeed}-${ev.id}`,
    rivalAggression: career.rivalAggression(),
    shipId: 0
  };
}

describe('careerGridTuning', () => {
  it('only tunes career events', () => {
    expect(careerGridTuning(null, RIVAL_IDS)).toBe(null);
    expect(careerGridTuning({ kind: 'licence', testId: 'steer' }, RIVAL_IDS)).toBe(null);
    expect(careerGridTuning('race', RIVAL_IDS)).toBe(null);
    expect(careerGridTuning(launchFor(), RIVAL_IDS)).not.toBe(null);
  });

  it('scales skill by the event and clamps it', () => {
    expect(scaledSkill(0.9, 0.8)).toBeCloseTo(0.72);
    expect(scaledSkill(0.96, 1.785)).toBe(CAREER_AI_TUNING.SKILL_MAX);
    expect(scaledSkill(0.75, 0.1)).toBe(CAREER_AI_TUNING.SKILL_MIN);
    expect(scaledSkill(0.8, NaN)).toBe(0.8);
    expect(scaledSkill(0.8, -2)).toBe(0.8);
  });

  it('takes aggression from the launch, clamped, falling back to the base', () => {
    const t = careerGridTuning({ ...launchFor(), rivalAggression: { ai_01: 0.5, ai_02: 7, ai_03: 'x', __proto__: { ai_04: 0.1 } } }, RIVAL_IDS);
    expect(t.forRival('ai_01', 0.9, 0.8).aggression).toBe(0.5);
    expect(t.forRival('ai_02', 0.9, 0.8).aggression).toBe(1);
    expect(t.forRival('ai_03', 0.9, 0.8).aggression).toBe(0.8);
    expect(t.forRival('ai_04', 0.9, 0.42).aggression).toBe(0.42);
  });

  it('defaults a missing or invalid skill scale to 1', () => {
    const t = careerGridTuning({ ...launchFor(), aiSkillScale: 'hard' }, RIVAL_IDS);
    expect(t.skillScale).toBe(1);
    expect(t.forRival('ai_01', 0.9, 0.8).skill).toBe(0.9);
  });
});

describe('CareerRadio', () => {
  const opts = { seed: 'S1', circuitId: 'neo_tokyo', rivalIds: RIVAL_IDS };

  it('speaks persona contact lines from a seeded stream', () => {
    const a = new CareerRadio(opts);
    const b = new CareerRadio(opts);
    const seqA = [];
    const seqB = [];
    for (let i = 0; i < 20; i++) {
      const id = RIVAL_IDS[i % RIVAL_IDS.length];
      seqA.push(a.line(id), a.cooldown(0.5));
      seqB.push(b.line(id), b.cooldown(0.5));
    }
    expect(seqA).toEqual(seqB);
    for (let i = 0; i < 20; i += 2) {
      const id = RIVAL_IDS[(i / 2) % RIVAL_IDS.length];
      expect(commLinePool(id, CONTACT_CONTEXT, 'neo_tokyo')).toContain(seqA[i]);
    }
  });

  it('varies with the seed and has no lines for unknown rivals', () => {
    const lines = (seed) => {
      const r = new CareerRadio({ ...opts, seed });
      return Array.from({ length: 12 }, () => r.line('ai_04'));
    };
    expect(lines('A')).not.toEqual(lines('B'));
    expect(new CareerRadio(opts).line('nobody')).toBe(null);
  });

  it('lets aggressive rivals talk more often', () => {
    const calm = new CareerRadio(opts).cooldown(0);
    const angry = new CareerRadio(opts).cooldown(1);
    expect(angry).toBeLessThan(calm);
    expect(angry).toBeGreaterThan(0);
  });

  it('every persona has contact lines', () => {
    for (const p of RIVAL_PERSONAS) expect(commLinePool(p.rivalId, CONTACT_CONTEXT).length).toBeGreaterThan(0);
  });
});

describe('GrandPrixGrid career tuning', () => {
  /** @type {GrandPrixGrid} */
  let grid;
  beforeEach(() => {
    eventBus.clear();
    grid = new GrandPrixGrid();
  });

  it('applies the launch to every rival and restores defaults afterwards', () => {
    const career = new CareerState('GRID');
    career.applyRaceResult({ eventId: 'rookie-1', circuitId: 'neo_tokyo', modeId: 'GRAND_PRIX', position: 3, ramsByRival: { ai_04: 4 } });
    const launch = launchFor(career);
    expect(grid.configureCareer(launch)).toBe(true);
    expect(grid.careerEventId).toBe(launch.eventId);
    for (const r of grid.rivals) {
      expect(r.skill).toBeCloseTo(scaledSkill(r.baseSkill, launch.aiSkillScale));
      expect(r.aggression).toBeCloseTo(launch.rivalAggression[r.id]);
      expect(r.tactics).toBe(true);
      expect(r.radio).not.toBe(null);
    }
    const bruiser = grid.rivals.find((r) => r.id === 'ai_04');
    expect(bruiser.aggression).toBeGreaterThan(bruiser.baseAggression);

    grid.clearCareerTuning();
    for (const [i, r] of grid.rivals.entries()) {
      expect(r.skill).toBe(CONFIG.AI_RIVALS[i].skill);
      expect(r.aggression).toBe(CONFIG.AI_RIVALS[i].aggression);
      expect(r.tactics).toBe(false);
      expect(r.radio).toBe(null);
    }
    expect(grid.careerEventId).toBe(null);
  });

  it('licence drills and Quick Race launches reset to defaults', () => {
    grid.configureCareer(launchFor());
    expect(grid.configureCareer({ kind: 'licence', testId: 'steer' })).toBe(false);
    expect(grid.rivals.every((r) => !r.tactics && r.radio === null)).toBe(true);
  });

  it('career radio uses the seeded stream, never Math.random', () => {
    grid.configureCareer(launchFor());
    const rival = grid.rivals.find((r) => r.id === 'ai_06');
    const random = vi.spyOn(Math, 'random');
    rival.resetToGrid(3, 2400);
    expect(rival.quoteCooldown).toBeGreaterThanOrEqual(CAREER_AI_TUNING.RADIO_START_MIN);
    rival.quoteCooldown = 0;
    const heard = [];
    eventBus.on(Events.RADIO_COMMS, (msg) => heard.push(msg));
    rival.triggerRadioQuote();
    rival.triggerRadioQuote(); // on cooldown now
    expect(random).not.toHaveBeenCalled();
    random.mockRestore();
    expect(heard).toHaveLength(1);
    expect(heard[0].sender).toBe(rival.callsign);
    expect(commLinePool('ai_06', CONTACT_CONTEXT, launchFor().circuitId)).toContain(heard[0].quote);
    expect(rival.quoteCooldown).toBeGreaterThan(0);
  });

  it('replays the same radio lines for the same event seed', () => {
    const run = () => {
      const g = new GrandPrixGrid();
      g.configureCareer(launchFor());
      const out = [];
      eventBus.clear();
      eventBus.on(Events.RADIO_COMMS, (msg) => out.push(msg.quote));
      for (const r of g.rivals) {
        r.resetToGrid(0, 2400);
        r.quoteCooldown = 0;
        r.triggerRadioQuote();
      }
      return out;
    };
    expect(run()).toEqual(run());
  });

  it('aggressive tuned rivals go for the player lane; default rivals do not', () => {
    const rival = grid.rivals[0];
    const pick = () => {
      rival.d = 0;
      rival.targetD = 0;
      rival.s = 100;
      rival._evaluateTargetLane([], 110, 5);
      return rival.targetD;
    };
    expect(pick()).toBe(0);
    rival.applyTuning({ skill: rival.baseSkill, aggression: 1, radio: null });
    expect(pick()).toBe(5);
    rival.applyTuning({ skill: rival.baseSkill, aggression: 0, radio: null });
    expect(pick()).toBe(0);
  });
});
