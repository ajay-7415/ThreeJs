// @ts-check
/**
 * CYBERDRIVE 2099 — Sponsor Contracts (optional per-race objectives).
 * Before a career event the player is offered a few seeded sponsor
 * contracts (near-misses, clean laps, boss damage, top-N finish, overtakes)
 * and may sign up to MAX_ACTIVE_CONTRACTS. After the race each signed
 * contract is evaluated against the RaceResult and pays credits, with a
 * bonus for the stretch target. Failing a contract costs nothing.
 *
 * These are separate from raceDirector's CONTRACT_TEMPLATES, which are
 * in-race mini-missions counted live from event-bus events.
 * Sponsor names are original.
 */

import { CONFIG } from '../config/constants.js';
import { getCircuitById } from '../track/circuitRegistry.js';
import { GAME_MODE_SPECS } from '../modes/gameModes.js';
import { CALENDAR_TUNING } from './championshipCalendar.js';
import { deepFreeze, isPlainObject, makeRng, roundTo, toCount, toInt } from './careerUtil.js';

/** @typedef {import('./championshipCalendar.js').ChampionshipEvent} ChampionshipEvent */
/** @typedef {import('./careerState.js').RaceResult} RaceResult */

/** @typedef {'NEAR_MISSES'|'CLEAN_LAPS'|'BOSS_DAMAGE'|'TOP_N'|'OVERTAKES'} ContractKind */

/**
 * @typedef {Object} Sponsor
 * @property {string} id
 * @property {string} name
 * @property {string} tagline
 * @property {ContractKind[]} favoredKinds
 * @property {number} payoutMultiplier
 */

/**
 * @typedef {Object} SponsorContract
 * @property {string} id               `${eventId}:${sponsorId}:${kind}`
 * @property {string} eventId
 * @property {string} sponsorId
 * @property {string} sponsorName
 * @property {ContractKind} kind
 * @property {number} target           Count to reach, or the N in top-N.
 * @property {number|null} stretchTarget
 * @property {number} payout           Credits when the target is met.
 * @property {number} stretchBonus     Extra credits when the stretch target is met.
 * @property {string} description
 */

/**
 * @typedef {Object} ContractEvaluation
 * @property {string} contractId
 * @property {boolean} met
 * @property {boolean} stretchMet
 * @property {number} value            Measured value (position for TOP_N).
 * @property {number} progress         0..1 towards the main target.
 * @property {number} credits          Credits paid.
 */

export const ContractKind = Object.freeze({
  NEAR_MISSES: 'NEAR_MISSES',
  CLEAN_LAPS: 'CLEAN_LAPS',
  BOSS_DAMAGE: 'BOSS_DAMAGE',
  TOP_N: 'TOP_N',
  OVERTAKES: 'OVERTAKES'
});

export const CONTRACT_TUNING = deepFreeze({
  OFFERS_PER_EVENT: 3,
  MAX_ACTIVE_CONTRACTS: 2,
  STRETCH_FACTOR: 1.5,
  STRETCH_BONUS: 0.5,
  NEAR_MISSES_PER_LAP: [3, 6],
  NEAR_MISSES_PER_SECTOR: [8, 14],
  NEAR_MISSES_GAUNTLET: [10, 20],
  BOSS_DAMAGE_FRACTION: [0.4, 0.8],
  TOP_N_RANGE: [1, 5],
  OVERTAKES_RANGE: [3, 6],
  /** Credits per unit of target (TOP_N uses TOP_N_PAYOUT instead). */
  PAYOUT_PER_UNIT: { NEAR_MISSES: 12, CLEAN_LAPS: 90, BOSS_DAMAGE: 3, OVERTAKES: 45 },
  TOP_N_PAYOUT: [500, 380, 300, 240, 200]
});

/** @type {ReadonlyArray<Sponsor>} */
export const SPONSORS = deepFreeze([
  { id: 'voltwake', name: 'VOLTWAKE CELLS', tagline: 'Charge harder.', favoredKinds: ['NEAR_MISSES', 'OVERTAKES'], payoutMultiplier: 1.0 },
  { id: 'nullpoint', name: 'NULLPOINT ASSURANCE', tagline: 'Nothing happened. Keep it that way.', favoredKinds: ['CLEAN_LAPS', 'TOP_N'], payoutMultiplier: 1.1 },
  { id: 'glasshalo', name: 'GLASSHALO OPTICS', tagline: 'See the apex first.', favoredKinds: ['TOP_N', 'NEAR_MISSES'], payoutMultiplier: 0.95 },
  { id: 'kryogrip', name: 'KRYOGRIP COMPOUNDS', tagline: 'Stick to the line.', favoredKinds: ['CLEAN_LAPS', 'OVERTAKES'], payoutMultiplier: 1.0 },
  { id: 'prismcast', name: 'PRISMCAST NETWORK', tagline: 'Make it watchable.', favoredKinds: ['NEAR_MISSES', 'BOSS_DAMAGE', 'OVERTAKES'], payoutMultiplier: 1.05 },
  { id: 'kestreline', name: 'KESTRELINE FREIGHT', tagline: 'Heavy loads, hard targets.', favoredKinds: ['BOSS_DAMAGE', 'TOP_N'], payoutMultiplier: 1.15 }
]);

/**
 * @param {string} id
 * @returns {Sponsor|null}
 */
export function getSponsor(id) {
  return SPONSORS.find((s) => s.id === id) || null;
}

/**
 * Total hit points of a boss (two shield generators plus the core).
 * @param {string} bossId
 * @returns {number}
 */
function bossHitPoints(bossId) {
  const boss = /** @type {any} */ (CONFIG.BOSSES)[bossId];
  return boss ? boss.genHealth * 2 + boss.coreHealth : 0;
}

/**
 * Boss hit points available in an event (0 when the mode has no boss).
 * @param {ChampionshipEvent} event
 * @returns {number}
 */
export function eventBossHitPoints(event) {
  const spec = /** @type {any} */ (GAME_MODE_SPECS)[event.modeId];
  if (!spec || !spec.hasBoss) return 0;
  if (Array.isArray(spec.bossOrder)) return spec.bossOrder.reduce((sum, /** @type {string} */ id) => sum + bossHitPoints(id), 0);
  return bossHitPoints(getCircuitById(event.circuitId).bossId);
}

/**
 * Contract kinds that make sense for an event's mode.
 * @param {ChampionshipEvent} event
 * @returns {ContractKind[]}
 */
export function applicableKinds(event) {
  const spec = /** @type {any} */ (GAME_MODE_SPECS)[event.modeId];
  if (!spec) return [];
  /** @type {ContractKind[]} */
  const kinds = ['NEAR_MISSES', 'TOP_N'];
  if (spec.hasLaps && event.laps > 0) kinds.push('CLEAN_LAPS');
  if (spec.hasBoss && eventBossHitPoints(event) > 0) kinds.push('BOSS_DAMAGE');
  if (spec.hasRivals) kinds.push('OVERTAKES');
  return kinds;
}

/**
 * @param {import('../core/rng.js').SeededRNG} rng
 * @param {ChampionshipEvent} event
 * @param {ContractKind} kind
 * @returns {{ target: number, stretchTarget: number|null }}
 */
function rollTarget(rng, event, kind) {
  const T = CONTRACT_TUNING;
  const league = event.leagueIndex;
  switch (kind) {
    case 'NEAR_MISSES': {
      let target;
      if (event.laps > 0) target = rng.int(T.NEAR_MISSES_PER_LAP[0], T.NEAR_MISSES_PER_LAP[1]) * event.laps;
      else if (event.sectors > 0) target = rng.int(T.NEAR_MISSES_PER_SECTOR[0], T.NEAR_MISSES_PER_SECTOR[1]) * event.sectors;
      else target = rng.int(T.NEAR_MISSES_GAUNTLET[0], T.NEAR_MISSES_GAUNTLET[1]);
      target += league * 2;
      return { target, stretchTarget: Math.ceil(target * T.STRETCH_FACTOR) };
    }
    case 'CLEAN_LAPS': {
      const target = rng.int(Math.max(1, Math.ceil(event.laps / 2)), event.laps);
      return { target, stretchTarget: target < event.laps ? event.laps : null };
    }
    case 'BOSS_DAMAGE': {
      const hp = eventBossHitPoints(event);
      const target = Math.max(1, Math.round(hp * rng.range(T.BOSS_DAMAGE_FRACTION[0], T.BOSS_DAMAGE_FRACTION[1])));
      const stretch = Math.min(hp, Math.ceil(target * T.STRETCH_FACTOR));
      return { target, stretchTarget: stretch > target ? stretch : null };
    }
    case 'TOP_N': {
      const target = rng.int(T.TOP_N_RANGE[0], T.TOP_N_RANGE[1]);
      return { target, stretchTarget: target > 1 ? 1 : null };
    }
    case 'OVERTAKES':
    default: {
      const target = rng.int(T.OVERTAKES_RANGE[0], T.OVERTAKES_RANGE[1]) + league;
      return { target, stretchTarget: Math.ceil(target * T.STRETCH_FACTOR) };
    }
  }
}

/**
 * @param {ContractKind} kind
 * @param {number} target
 * @returns {string}
 */
function describe(kind, target) {
  switch (kind) {
    case 'NEAR_MISSES': return `Pull off ${target} near-misses`;
    case 'CLEAN_LAPS': return `Drive ${target} clean lap${target === 1 ? '' : 's'}`;
    case 'BOSS_DAMAGE': return `Deal ${target} damage to the boss`;
    case 'TOP_N': return target === 1 ? 'Win the race' : `Finish in the top ${target}`;
    case 'OVERTAKES':
    default: return `Make ${target} overtakes`;
  }
}

/**
 * Credits for meeting a contract target.
 * @param {ContractKind} kind
 * @param {number} target
 * @param {Sponsor} sponsor
 * @param {number} leagueIndex
 * @returns {number}
 */
export function contractPayout(kind, target, sponsor, leagueIndex) {
  const T = CONTRACT_TUNING;
  const base = kind === 'TOP_N'
    ? T.TOP_N_PAYOUT[Math.min(T.TOP_N_PAYOUT.length, Math.max(1, target)) - 1]
    : target * /** @type {Record<string, number>} */ (T.PAYOUT_PER_UNIT)[kind];
  const league = CALENDAR_TUNING.LEAGUE_PAYOUT[leagueIndex] || 1;
  return roundTo(base * sponsor.payoutMultiplier * league, 10);
}

/**
 * Seeded contract offers for an event. The same (event, seed) always gives
 * the same offers, which is also how saved contracts are re-validated.
 * @param {ChampionshipEvent} event
 * @param {string} seed
 * @param {number} [count]
 * @returns {SponsorContract[]}
 */
export function generateContractOffers(event, seed, count = CONTRACT_TUNING.OFFERS_PER_EVENT) {
  const rng = makeRng('CONTRACT', seed, event.id);
  const applicable = applicableKinds(event);
  const sponsors = [...SPONSORS];
  /** @type {Set<string>} */
  const usedKinds = new Set();
  /** @type {SponsorContract[]} */
  const offers = [];
  const n = toInt(count, 0, applicable.length, 0);
  while (offers.length < n && sponsors.length > 0) {
    const sponsor = sponsors.splice(rng.int(0, sponsors.length - 1), 1)[0];
    let pool = sponsor.favoredKinds.filter((k) => applicable.includes(k) && !usedKinds.has(k));
    if (pool.length === 0) pool = applicable.filter((k) => !usedKinds.has(k));
    if (pool.length === 0) break;
    const kind = /** @type {ContractKind} */ (rng.pick(pool));
    usedKinds.add(kind);
    const { target, stretchTarget } = rollTarget(rng, event, kind);
    const payout = contractPayout(kind, target, sponsor, event.leagueIndex);
    offers.push({
      id: `${event.id}:${sponsor.id}:${kind}`,
      eventId: event.id,
      sponsorId: sponsor.id,
      sponsorName: sponsor.name,
      kind,
      target,
      stretchTarget,
      payout,
      stretchBonus: stretchTarget === null ? 0 : roundTo(payout * CONTRACT_TUNING.STRETCH_BONUS, 10),
      description: describe(kind, target)
    });
  }
  return offers;
}

/**
 * Measured value for a contract kind from a race result.
 * @param {ContractKind} kind
 * @param {Partial<RaceResult>} result
 * @returns {number}
 */
function measure(kind, result) {
  switch (kind) {
    case 'NEAR_MISSES': return toCount(result.nearMisses);
    case 'CLEAN_LAPS': return toCount(result.cleanLaps);
    case 'BOSS_DAMAGE': return toCount(result.bossDamage);
    case 'OVERTAKES': return toCount(result.overtakes);
    case 'TOP_N':
    default: return result.dnf === true ? 0 : toCount(result.position);
  }
}

/**
 * Evaluate one contract against a race result.
 * @param {SponsorContract} contract
 * @param {Partial<RaceResult>} result
 * @returns {ContractEvaluation}
 */
export function evaluateContract(contract, result) {
  const r = isPlainObject(result) ? /** @type {Partial<RaceResult>} */ (result) : {};
  const value = measure(contract.kind, r);
  let met;
  let stretchMet;
  let progress;
  if (contract.kind === 'TOP_N') {
    met = value >= 1 && value <= contract.target;
    stretchMet = met && contract.stretchTarget !== null && value <= contract.stretchTarget;
    progress = met ? 1 : 0;
  } else {
    met = value >= contract.target;
    stretchMet = met && contract.stretchTarget !== null && value >= contract.stretchTarget;
    progress = contract.target > 0 ? Math.min(1, value / contract.target) : 1;
  }
  const credits = (met ? contract.payout : 0) + (stretchMet ? contract.stretchBonus : 0);
  return { contractId: contract.id, met, stretchMet, value, progress, credits };
}

/**
 * Evaluate all signed contracts and total the payout.
 * @param {ReadonlyArray<SponsorContract>} contracts
 * @param {Partial<RaceResult>} result
 * @returns {{ results: ContractEvaluation[], totalCredits: number }}
 */
export function settleContracts(contracts, result) {
  const results = (Array.isArray(contracts) ? contracts : []).map((c) => evaluateContract(c, result));
  return { results, totalCredits: results.reduce((sum, r) => sum + r.credits, 0) };
}

/**
 * Re-validate saved contracts: keep only ids that the (event, seed) offer
 * set really contains, using the regenerated copy so tampered targets or
 * payouts are discarded. At most MAX_ACTIVE_CONTRACTS survive.
 * @param {unknown} raw
 * @param {ChampionshipEvent|null} event
 * @param {string} seed
 * @returns {SponsorContract[]}
 */
export function repairContracts(raw, event, seed) {
  if (!event || !Array.isArray(raw)) return [];
  const offers = new Map(generateContractOffers(event, seed).map((o) => [o.id, o]));
  /** @type {SponsorContract[]} */
  const out = [];
  for (const item of raw) {
    const id = isPlainObject(item) ? item.id : item;
    if (typeof id !== 'string') continue;
    const offer = offers.get(id);
    if (offer && !out.some((c) => c.id === id)) out.push(offer);
    if (out.length >= CONTRACT_TUNING.MAX_ACTIVE_CONTRACTS) break;
  }
  return out;
}

