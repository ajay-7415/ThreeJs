// @ts-check
/**
 * CYBERDRIVE 2099 — Career tuning for the AI grid.
 *
 * Turns a hub CareerEventLaunch into per-rival settings: skill scaled by the
 * event's aiSkillScale, aggression from the career (persona base + grudge),
 * and a seeded radio that speaks persona comm lines. Quick Race and every
 * other mode run without tuning, so rivals keep their CONFIG.AI_RIVALS values.
 *
 * Pure logic (no three.js) so it is unit-testable; rivalBrain applies it.
 */

import { makeRng } from '../career/careerUtil.js';
import { commLinePool } from '../career/rivalPersonas.js';

export const CAREER_AI_TUNING = Object.freeze({
  /** Clamp for skill after scaling (rookie events slow rivals, Singularity speeds them up). */
  SKILL_MIN: 0.35,
  SKILL_MAX: 1.6,
  /** Seconds between radio lines from the same rival: MIN + random * SPAN, shorter when aggressive. */
  RADIO_COOLDOWN_MIN: 14,
  RADIO_COOLDOWN_SPAN: 16,
  /** First radio window after the start, seconds. */
  RADIO_START_MIN: 6,
  RADIO_START_SPAN: 10,
  /** Tactics: player-lane hunting range (m) and lane weight at aggression 1. */
  HUNT_RANGE: 40,
  HUNT_WEIGHT: 7,
  /** Tactics: extra boost window ahead of the player (m) at aggression 1. */
  BOOST_WINDOW_BONUS: 20
});

/** Comm context for an in-race contact with the player. */
export const CONTACT_CONTEXT = 'post_rammed';

/**
 * @param {number} baseSkill
 * @param {number} scale
 * @returns {number}
 */
export function scaledSkill(baseSkill, scale) {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return Math.min(CAREER_AI_TUNING.SKILL_MAX, Math.max(CAREER_AI_TUNING.SKILL_MIN, baseSkill * s));
}

/**
 * Seeded rival radio for one career race. Line pools are built up front, so a
 * contact mid-race only draws numbers from the stream.
 */
export class CareerRadio {
  /**
   * @param {{ seed: string, circuitId?: string, rivalIds: ReadonlyArray<string> }} opts
   */
  constructor(opts) {
    this.rng = makeRng(opts.seed, 'radio');
    /** @type {Map<string, string[]>} */
    this.pools = new Map();
    for (const id of opts.rivalIds) {
      const pool = commLinePool(id, CONTACT_CONTEXT, opts.circuitId);
      if (pool.length > 0) this.pools.set(id, pool);
    }
  }

  /**
   * @param {string} rivalId
   * @returns {string|null}
   */
  line(rivalId) {
    const pool = this.pools.get(rivalId);
    if (!pool) return null;
    return pool[this.rng.int(0, pool.length - 1)];
  }

  /**
   * Seconds until the rival may speak again.
   * @param {number} aggression 0..1, aggressive rivals talk more
   */
  cooldown(aggression) {
    const a = Math.min(1, Math.max(0, aggression));
    return (CAREER_AI_TUNING.RADIO_COOLDOWN_MIN + this.rng.next() * CAREER_AI_TUNING.RADIO_COOLDOWN_SPAN) * (1.25 - 0.5 * a);
  }

  /** Seconds before the first line of the race. */
  startDelay() {
    return CAREER_AI_TUNING.RADIO_START_MIN + this.rng.next() * CAREER_AI_TUNING.RADIO_START_SPAN;
  }
}

/**
 * @typedef {Object} RivalTuning
 * @property {number} skill
 * @property {number} aggression
 * @property {CareerRadio} radio
 */

/**
 * @typedef {Object} CareerGridTuning
 * @property {number} skillScale
 * @property {(rivalId: string, baseSkill: number, baseAggression: number) => RivalTuning} forRival
 */

/**
 * Build grid tuning from a hub launch. Returns null for anything that is not a
 * career event (licence drills, malformed input), meaning "use defaults".
 * @param {any} launch
 * @param {ReadonlyArray<string>} rivalIds
 * @returns {CareerGridTuning|null}
 */
export function careerGridTuning(launch, rivalIds) {
  if (!launch || launch.kind !== 'career-event') return null;
  const skillScale = Number.isFinite(launch.aiSkillScale) && launch.aiSkillScale > 0 ? launch.aiSkillScale : 1;
  const aggressionMap = launch.rivalAggression && typeof launch.rivalAggression === 'object' ? launch.rivalAggression : {};
  const radio = new CareerRadio({ seed: String(launch.seed || launch.eventId || 'CAREER'), circuitId: launch.circuitId, rivalIds });
  return {
    skillScale,
    forRival(rivalId, baseSkill, baseAggression) {
      const raw = Object.prototype.hasOwnProperty.call(aggressionMap, rivalId) ? Number(aggressionMap[rivalId]) : NaN;
      return {
        skill: scaledSkill(baseSkill, skillScale),
        aggression: Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : baseAggression,
        radio
      };
    }
  };
}
