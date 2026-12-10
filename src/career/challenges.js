// @ts-check
/**
 * CYBERDRIVE 2099 — Daily & Weekly Challenges.
 * Seeded from the UTC date, so every player gets the same set on the same
 * day / ISO week. The daily seed string uses the same "CYB-YYYYMMDD" format
 * as SeededRNG.getDailySeedString(), so the challenges line up with the
 * existing daily run seed. Progress is accumulated across races until the
 * period ends; ids encode their period, so stale progress can be pruned
 * without the challenge objects.
 *
 * Circuit-specific challenges only use rookie-league circuits, which every
 * career starts with, so a new player can always complete them.
 */

import { GameModeId } from '../config/constants.js';
import { getCircuitById } from '../track/circuitRegistry.js';
import { GAME_MODE_SPECS } from '../modes/gameModes.js';
import { LEAGUES } from './championshipCalendar.js';
import { deepFreeze, isPlainObject, isSafeKey, makeRng, roundTo, toCount, toNum } from './careerUtil.js';

/** @typedef {import('./careerState.js').RaceResult} RaceResult */

/** @typedef {'daily'|'weekly'} ChallengePeriod */
/** @typedef {'NEAR_MISSES'|'CLEAN_LAPS'|'OVERTAKES'|'PODIUMS'|'WINS'|'BOSS_DAMAGE'|'RACES_ON_CIRCUIT'|'RACES_IN_MODE'} ChallengeKind */

/**
 * @typedef {Object} Challenge
 * @property {string} id            "daily-20261210-0" or "weekly-2026W50-2"
 * @property {ChallengePeriod} period
 * @property {string} periodKey     "20261210" or "2026W50"
 * @property {ChallengeKind} kind
 * @property {number} target
 * @property {string|null} circuitId
 * @property {string|null} modeId
 * @property {number} reward        Credits on completion.
 * @property {number} expiresAt     UTC ms when the period ends.
 * @property {string} description
 */

/** @typedef {Record<string, number>} ChallengeProgress */

const DAY_MS = 86400000;

/**
 * @typedef {Object} ChallengeTemplate
 * @property {ChallengeKind} kind
 * @property {[number, number]|null} daily   Target range, null if not offered daily.
 * @property {[number, number]|null} weekly
 * @property {number} step                   Targets are rounded to this.
 * @property {number} rewardPerUnit
 * @property {'circuit'|'mode'|null} needs
 */

export const CHALLENGE_TUNING = deepFreeze({
  DAILY_COUNT: 3,
  WEEKLY_COUNT: 3,
  /** Most progress entries read from untrusted data. */
  MAX_PROGRESS_KEYS: 64,
  /** @type {ChallengeTemplate[]} */
  TEMPLATES: [
    { kind: 'NEAR_MISSES', daily: [15, 30], weekly: [90, 160], step: 5, rewardPerUnit: 10, needs: null },
    { kind: 'CLEAN_LAPS', daily: [3, 6], weekly: [15, 25], step: 1, rewardPerUnit: 60, needs: null },
    { kind: 'OVERTAKES', daily: [8, 15], weekly: [40, 70], step: 1, rewardPerUnit: 20, needs: null },
    { kind: 'PODIUMS', daily: [1, 3], weekly: [5, 10], step: 1, rewardPerUnit: 150, needs: null },
    { kind: 'WINS', daily: null, weekly: [2, 5], step: 1, rewardPerUnit: 300, needs: null },
    { kind: 'BOSS_DAMAGE', daily: [100, 200], weekly: [500, 900], step: 25, rewardPerUnit: 2, needs: null },
    { kind: 'RACES_ON_CIRCUIT', daily: [2, 3], weekly: [6, 10], step: 1, rewardPerUnit: 80, needs: 'circuit' },
    { kind: 'RACES_IN_MODE', daily: [2, 3], weekly: [6, 10], step: 1, rewardPerUnit: 70, needs: 'mode' }
  ]
});

/** Circuits every career starts with (the rookie league's). */
const CHALLENGE_CIRCUITS = Object.freeze([...new Set(LEAGUES[0].events.map((e) => e.circuitId))]);
const CHALLENGE_MODES = Object.freeze(Object.values(GameModeId));

/**
 * @param {Date|number|string} input
 * @returns {Date}
 */
function toDate(input) {
  const d = input instanceof Date ? new Date(input.getTime()) : new Date(input);
  if (Number.isNaN(d.getTime())) throw new RangeError(`invalid date: ${String(input)}`);
  return d;
}

/** @param {number} n */
const pad2 = (n) => String(n).padStart(2, '0');

/**
 * "YYYYMMDD" for the UTC day.
 * @param {Date|number|string} date
 * @returns {string}
 */
export function utcDayKey(date) {
  const d = toDate(date);
  return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}`;
}

/**
 * ISO-8601 week of the UTC date as "YYYYWww" (weeks start on Monday).
 * @param {Date|number|string} date
 * @returns {string}
 */
export function utcWeekKey(date) {
  const d = toDate(date);
  const day = d.getUTCDay() || 7;
  const thursday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - day));
  const year = thursday.getUTCFullYear();
  const week = Math.ceil(((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS + 1) / 7);
  return `${year}W${pad2(week)}`;
}

/**
 * Seed for the daily set (same format as SeededRNG.getDailySeedString()).
 * @param {Date|number|string} date
 * @returns {string}
 */
export function dailySeedString(date) {
  return `CYB-${utcDayKey(date)}`;
}

/**
 * @param {Date|number|string} date
 * @returns {string}
 */
export function weeklySeedString(date) {
  return `CYB-${utcWeekKey(date)}`;
}

/**
 * Start (UTC ms) of a period key, or null if malformed.
 * @param {ChallengePeriod} period
 * @param {string} key
 * @returns {number|null}
 */
function periodStart(period, key) {
  if (period === 'daily') {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(key);
    if (!m) return null;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    return utcDayKey(t) === key ? t : null;
  }
  const m = /^(\d{4})W(\d{2})$/.exec(key);
  if (!m) return null;
  // Monday of ISO week 1 is the Monday on or before 4 January.
  const jan4 = Date.UTC(+m[1], 0, 4);
  const jan4Day = new Date(jan4).getUTCDay() || 7;
  const t = jan4 - (jan4Day - 1) * DAY_MS + (+m[2] - 1) * 7 * DAY_MS;
  return utcWeekKey(t) === key ? t : null;
}

/**
 * @param {ChallengePeriod} period
 * @param {string} key
 * @returns {number|null}
 */
function periodEnd(period, key) {
  const start = periodStart(period, key);
  if (start === null) return null;
  return start + (period === 'daily' ? DAY_MS : 7 * DAY_MS);
}

/**
 * @param {ChallengeKind} kind
 * @param {number} target
 * @param {string|null} circuitId
 * @param {string|null} modeId
 * @returns {string}
 */
function describe(kind, target, circuitId, modeId) {
  switch (kind) {
    case 'NEAR_MISSES': return `Pull off ${target} near-misses`;
    case 'CLEAN_LAPS': return `Drive ${target} clean laps`;
    case 'OVERTAKES': return `Make ${target} overtakes`;
    case 'PODIUMS': return `Finish on the podium ${target} time${target === 1 ? '' : 's'}`;
    case 'WINS': return `Win ${target} races`;
    case 'BOSS_DAMAGE': return `Deal ${target} damage to bosses`;
    case 'RACES_ON_CIRCUIT': return `Finish ${target} races at ${getCircuitById(/** @type {string} */ (circuitId)).name}`;
    case 'RACES_IN_MODE':
    default: return `Finish ${target} ${/** @type {any} */ (GAME_MODE_SPECS)[/** @type {string} */ (modeId)].name} races`;
  }
}

/**
 * @param {ChallengePeriod} period
 * @param {Date|number|string} date
 * @returns {Challenge[]}
 */
function generate(period, date) {
  const key = period === 'daily' ? utcDayKey(date) : utcWeekKey(date);
  const expiresAt = /** @type {number} */ (periodEnd(period, key));
  const rng = makeRng('CHALLENGES', period === 'daily' ? dailySeedString(date) : weeklySeedString(date));
  const pool = CHALLENGE_TUNING.TEMPLATES.filter((t) => t[period] !== null);
  const count = period === 'daily' ? CHALLENGE_TUNING.DAILY_COUNT : CHALLENGE_TUNING.WEEKLY_COUNT;
  /** @type {Challenge[]} */
  const out = [];
  while (out.length < count && pool.length > 0) {
    const tpl = pool.splice(rng.int(0, pool.length - 1), 1)[0];
    const range = /** @type {[number, number]} */ (tpl[period]);
    const target = Math.max(tpl.step, roundTo(rng.int(range[0], range[1]), tpl.step));
    const circuitId = tpl.needs === 'circuit' ? /** @type {string} */ (rng.pick([...CHALLENGE_CIRCUITS])) : null;
    const modeId = tpl.needs === 'mode' ? /** @type {string} */ (rng.pick([...CHALLENGE_MODES])) : null;
    out.push({
      id: `${period}-${key}-${out.length}`,
      period,
      periodKey: key,
      kind: tpl.kind,
      target,
      circuitId,
      modeId,
      reward: roundTo(target * tpl.rewardPerUnit, 10),
      expiresAt,
      description: describe(tpl.kind, target, circuitId, modeId)
    });
  }
  return out;
}

/**
 * The daily set for the UTC day containing `date`.
 * @param {Date|number|string} date
 * @returns {Challenge[]}
 */
export function getDailyChallenges(date) {
  return generate('daily', date);
}

/**
 * The weekly set for the ISO week containing `date`.
 * @param {Date|number|string} date
 * @returns {Challenge[]}
 */
export function getWeeklyChallenges(date) {
  return generate('weekly', date);
}

/**
 * Daily then weekly challenges active at `date`.
 * @param {Date|number|string} date
 * @returns {Challenge[]}
 */
export function getActiveChallenges(date) {
  return [...getDailyChallenges(date), ...getWeeklyChallenges(date)];
}

/**
 * @param {string} id
 * @returns {{ period: ChallengePeriod, key: string, index: number }|null}
 */
function parseId(id) {
  if (typeof id !== 'string') return null;
  const m = /^(daily|weekly)-(\d{8}|\d{4}W\d{2})-(\d)$/.exec(id);
  if (!m) return null;
  const period = /** @type {ChallengePeriod} */ (m[1]);
  if ((period === 'daily') !== /^\d{8}$/.test(m[2])) return null;
  return { period, key: m[2], index: +m[3] };
}

/**
 * Regenerate a challenge from its id (null if the id is not genuine).
 * @param {string} id
 * @returns {Challenge|null}
 */
export function getChallengeById(id) {
  const p = parseId(id);
  if (!p) return null;
  const start = periodStart(p.period, p.key);
  if (start === null) return null;
  return generate(p.period, start).find((c) => c.id === id) || null;
}

/**
 * When the challenge with this id expires (UTC ms), or null for a bad id.
 * @param {string} id
 * @returns {number|null}
 */
export function challengeExpiryFromId(id) {
  const p = parseId(id);
  return p ? periodEnd(p.period, p.key) : null;
}

/**
 * @param {Challenge} challenge
 * @param {Date|number|string} now
 * @returns {boolean}
 */
export function isChallengeExpired(challenge, now) {
  return toDate(now).getTime() >= challenge.expiresAt;
}

/**
 * @param {Challenge} challenge
 * @param {number} progress
 * @returns {boolean}
 */
export function isChallengeComplete(challenge, progress) {
  return toNum(progress, 0, Infinity, 0) >= challenge.target;
}

/**
 * How much one race adds to a challenge.
 * @param {Challenge} challenge
 * @param {Partial<RaceResult>} result
 * @returns {number}
 */
export function challengeIncrement(challenge, result) {
  if (!isPlainObject(result)) return 0;
  const finished = result.dnf !== true && toCount(result.position) >= 1;
  switch (challenge.kind) {
    case 'NEAR_MISSES': return toCount(result.nearMisses);
    case 'CLEAN_LAPS': return toCount(result.cleanLaps);
    case 'OVERTAKES': return toCount(result.overtakes);
    case 'BOSS_DAMAGE': return toCount(result.bossDamage);
    case 'PODIUMS': return finished && toCount(result.position) <= 3 ? 1 : 0;
    case 'WINS': return finished && toCount(result.position) === 1 ? 1 : 0;
    case 'RACES_ON_CIRCUIT': return finished && result.circuitId === challenge.circuitId ? 1 : 0;
    case 'RACES_IN_MODE': return finished && result.modeId === challenge.modeId ? 1 : 0;
    default: return 0;
  }
}

/**
 * Add a race to the progress of the active, unfinished challenges. Pure.
 * @param {ReadonlyArray<Challenge>} challenges
 * @param {ChallengeProgress} progress
 * @param {Partial<RaceResult>} result
 * @param {Date|number|string} now
 * @returns {{ progress: ChallengeProgress, completed: Challenge[] }}
 */
export function applyRaceToChallenges(challenges, progress, result, now) {
  const next = sanitizeChallengeProgress(progress, now);
  /** @type {Challenge[]} */
  const completed = [];
  for (const ch of challenges) {
    if (isChallengeExpired(ch, now)) continue;
    const before = next[ch.id] || 0;
    if (before >= ch.target) continue;
    const after = Math.min(ch.target, before + challengeIncrement(ch, result));
    if (after !== before) next[ch.id] = after;
    if (after >= ch.target) completed.push(ch);
  }
  return { progress: next, completed };
}

/**
 * Keep only genuine, unexpired challenge ids with progress clamped to the
 * target. Safe on untrusted input.
 * @param {unknown} raw
 * @param {Date|number|string} now
 * @returns {ChallengeProgress}
 */
export function sanitizeChallengeProgress(raw, now) {
  /** @type {ChallengeProgress} */
  const out = {};
  if (!isPlainObject(raw)) return out;
  const t = toDate(now).getTime();
  for (const id of Object.keys(raw).slice(0, CHALLENGE_TUNING.MAX_PROGRESS_KEYS)) {
    if (!isSafeKey(id)) continue;
    const exp = challengeExpiryFromId(id);
    if (exp === null || t >= exp) continue;
    const ch = getChallengeById(id);
    if (!ch) continue;
    const v = toNum(raw[id], 0, ch.target, 0);
    if (v > 0) out[id] = v;
  }
  return out;
}
