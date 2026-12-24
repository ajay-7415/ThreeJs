// @ts-check
/**
 * CYBERDRIVE 2099 — Career State.
 * One serializable career object: league, event index, season results
 * (standings and points are derived from them), rival grudges, active
 * sponsor contracts, unlocks, licences and challenge progress.
 * applyRaceResult() runs a finished race through every career system.
 * toJSON() / CareerState.fromJSON(raw) round-trip it; fromJSON treats its
 * input as untrusted and repairs anything invalid (GEMINI.md §2).
 *
 * Credits are NOT stored here: the save already has a single wallet.
 * Methods report credits earned and take the current balance when a price
 * must be checked, and the caller applies the change to the wallet.
 */

import { CONFIG } from '../config/constants.js';
import {
  LEAGUES,
  LEAGUE_COUNT,
  EVENTS_PER_LEAGUE,
  GRID_SIZE,
  GRID_DRIVER_IDS,
  RIVAL_IDS,
  getEvent,
  computeStandings,
  evaluatePromotion,
  simulateFieldOrder,
  eventPayout,
  checkEventEntry
} from './championshipCalendar.js';
import { applyRaceToGrudges, sanitizeGrudges, createGrudgeMap, effectiveAggression, pickPostRaceLine, pickPreRaceLine } from './rivalPersonas.js';
import { CONTRACT_TUNING, generateContractOffers, settleContracts, repairContracts } from './sponsorContracts.js';
import {
  startingUnlocks,
  whyLocked as whyNodeLocked,
  unlock as unlockNode,
  freeUnlocksAvailable,
  requirementsMetIgnoringCredits,
  getUnlockNode
} from './unlockTree.js';
import { getActiveChallenges, applyRaceToChallenges, sanitizeChallengeProgress } from './challenges.js';
import { LICENCE_IDS, bestMedal, getLicenceTest, isMedal } from './licenceTests.js';
import { PLAYER_ID, isPlainObject, isSafeKey, toCount, toInt, toNum } from './careerUtil.js';

export { PLAYER_ID };

/**
 * The single race-result shape every career module reads. The game fills it
 * in when a race ends; normalizeRaceResult() sanitises it.
 * @typedef {Object} RaceResult
 * @property {string} eventId          Calendar event id, or '' for a free race.
 * @property {string} circuitId        CIRCUIT_REGISTRY id.
 * @property {string} modeId           GameModeId.
 * @property {number} position         Player's 1-based finishing position; 0 when DNF.
 * @property {boolean} dnf             Did not finish.
 * @property {number} timeSec          Total race time.
 * @property {number} laps             Laps completed.
 * @property {number|null} bestLapSec
 * @property {number} nearMisses
 * @property {number} cleanLaps        Laps completed without shield damage.
 * @property {number} bossDamage       Damage dealt to bosses.
 * @property {number} bossesDefeated
 * @property {number} rams             Total rams on rivals (≥ sum of ramsByRival).
 * @property {Record<string, number>} ramsByRival       Rival id → rams by the player.
 * @property {number} overtakes        Total overtakes (≥ sum of overtakesByRival).
 * @property {Record<string, number>} overtakesByRival  Rival id → times the player passed them.
 * @property {string[]} finishOrder    Driver ids winner first (PLAYER_ID for the player);
 *                                     may be empty for solo modes: the career fills it in.
 * @property {string|null} fastestLapId
 * @property {number} shipId           CONFIG.SHIPS id driven, -1 if unknown.
 */

/**
 * @typedef {Object} SeasonRecord
 * @property {string} leagueId
 * @property {number} season
 * @property {number} position
 * @property {number} points
 * @property {boolean} promoted
 */

/**
 * @typedef {Object} RaceSummary
 * @property {boolean} countedAsEvent   The race was the current calendar event.
 * @property {string} eventId
 * @property {number} position
 * @property {boolean} dnf
 * @property {number} pointsEarned
 * @property {number} eventCredits
 * @property {import('./sponsorContracts.js').ContractEvaluation[]} contractResults
 * @property {number} contractCredits
 * @property {import('./challenges.js').Challenge[]} challengesCompleted
 * @property {number} challengeCredits
 * @property {number} trophyCredits
 * @property {number} creditsEarned     Total to add to the wallet.
 * @property {Record<string, number>} grudgeDeltas
 * @property {import('./rivalPersonas.js').CommLine[]} comms  Post-race radio lines.
 * @property {null | { leagueId: string, standings: import('./championshipCalendar.js').StandingRow[], promotion: import('./championshipCalendar.js').PromotionResult }} seasonEnd
 * @property {string[]} newUnlocks      Free nodes unlocked as a result.
 */

export const CAREER_SAVE_VERSION = 1;

export const CAREER_TUNING = Object.freeze({
  DEFAULT_SEED: 'CAREER',
  MAX_HISTORY: 64,
  MAX_SEASON: 1000000,
  MAX_TIME_SEC: 100000,
  /** Post-race radio lines per race. */
  POST_RACE_COMMS: 3,
  /** Pre-race radio lines per race. */
  PRE_RACE_COMMS: 2
});

const SEED_RE = /^[A-Z0-9_-]{1,32}$/;
const KNOWN_DRIVERS = new Set(GRID_DRIVER_IDS);
const KNOWN_RIVALS = new Set(RIVAL_IDS);

/**
 * @param {unknown} seed
 * @returns {string|null}
 */
function cleanSeed(seed) {
  if (typeof seed !== 'string') return null;
  const s = seed.trim().toUpperCase();
  return SEED_RE.test(s) ? s : null;
}

/**
 * Known rival ids only, counts sanitised.
 * @param {unknown} raw
 * @returns {Record<string, number>}
 */
function rivalCounts(raw) {
  /** @type {Record<string, number>} */
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const id of Object.keys(raw)) {
    if (!isSafeKey(id) || !KNOWN_RIVALS.has(id)) continue;
    const n = toCount(raw[id]);
    if (n > 0) out[id] = n;
  }
  return out;
}

/**
 * Known driver ids, de-duplicated, in order.
 * @param {unknown} raw
 * @returns {string[]}
 */
function cleanOrder(raw) {
  if (!Array.isArray(raw)) return [];
  /** @type {string[]} */
  const out = [];
  for (const id of raw.slice(0, GRID_SIZE * 2)) {
    if (typeof id === 'string' && KNOWN_DRIVERS.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * @param {Record<string, number>} m
 * @returns {number}
 */
const sum = (m) => Object.values(m).reduce((a, b) => a + b, 0);

/**
 * Sanitise an untrusted race result into a RaceResult.
 * @param {unknown} raw
 * @returns {RaceResult}
 */
export function normalizeRaceResult(raw) {
  const r = isPlainObject(raw) ? raw : {};
  const ramsByRival = rivalCounts(r.ramsByRival);
  const overtakesByRival = rivalCounts(r.overtakesByRival);
  const position = toInt(r.position, 0, GRID_SIZE, 0);
  const dnf = r.dnf === true || position === 0;
  const best = toNum(r.bestLapSec, 0, CAREER_TUNING.MAX_TIME_SEC, 0);
  return {
    eventId: typeof r.eventId === 'string' ? r.eventId : '',
    circuitId: typeof r.circuitId === 'string' ? r.circuitId : '',
    modeId: typeof r.modeId === 'string' ? r.modeId : '',
    position: dnf ? 0 : position,
    dnf,
    timeSec: toNum(r.timeSec, 0, CAREER_TUNING.MAX_TIME_SEC, 0),
    laps: toCount(r.laps),
    bestLapSec: best > 0 ? best : null,
    nearMisses: toCount(r.nearMisses),
    cleanLaps: toCount(r.cleanLaps),
    bossDamage: toCount(r.bossDamage),
    bossesDefeated: toCount(r.bossesDefeated),
    rams: Math.max(toCount(r.rams), sum(ramsByRival)),
    ramsByRival,
    overtakes: Math.max(toCount(r.overtakes), sum(overtakesByRival)),
    overtakesByRival,
    finishOrder: cleanOrder(r.finishOrder),
    fastestLapId: typeof r.fastestLapId === 'string' && KNOWN_DRIVERS.has(r.fastestLapId) ? r.fastestLapId : null,
    shipId: typeof r.shipId === 'number' && CONFIG.SHIPS.some((ship) => ship.id === r.shipId) ? r.shipId : -1
  };
}

/**
 * What the race session (src/race/raceSession.js) reports at the finish.
 * Required: eventId ('' for a free race), circuitId, modeId, position (or dnf).
 * Everything else is optional; missing counters read as 0.
 * @typedef {Object} RaceSessionSnapshot
 * @property {string} eventId
 * @property {string} circuitId
 * @property {string} modeId
 * @property {number} position                 1-based; ignored when dnf.
 * @property {boolean} [dnf]
 * @property {string[]} [finishOrder]          Driver ids, winner first, PLAYER_ID for the player.
 *                                             Include every rival for a real grid; leave it out for solo modes.
 * @property {number} [finishMs]               Player's total race time.
 * @property {number[]} [lapTimesMs]           Player's completed laps.
 * @property {number} [bestLapMs]              Player's best lap (defaults to min of lapTimesMs).
 * @property {string} [fastestLapId]           Driver with the fastest lap of the race (championship bonus point).
 * @property {number} [nearMisses]
 * @property {number} [cleanLaps]
 * @property {number} [bossDamage]
 * @property {number} [bossesDefeated]
 * @property {Record<string, number>} [rams]       Rival id -> rams by the player.
 * @property {Record<string, number>} [overtakes]  Rival id -> times the player passed them.
 * @property {number} [shipId]                 CONFIG.SHIPS id the player drove.
 */

/**
 * Adapter from a race-session snapshot to a normalised RaceResult.
 * @param {RaceSessionSnapshot|unknown} snapshot
 * @returns {RaceResult}
 */
export function buildRaceResultFromSession(snapshot) {
  const s = isPlainObject(snapshot) ? snapshot : {};
  const laps = Array.isArray(s.lapTimesMs)
    ? s.lapTimesMs.slice(0, 1000).filter((ms) => typeof ms === 'number' && Number.isFinite(ms) && ms > 0)
    : [];
  const bestMs = typeof s.bestLapMs === 'number' && s.bestLapMs > 0 ? s.bestLapMs : laps.length > 0 ? Math.min(...laps) : 0;
  return normalizeRaceResult({
    eventId: s.eventId,
    circuitId: s.circuitId,
    modeId: s.modeId,
    position: s.position,
    dnf: s.dnf === true,
    timeSec: typeof s.finishMs === 'number' ? s.finishMs / 1000 : 0,
    laps: laps.length,
    bestLapSec: bestMs / 1000,
    nearMisses: s.nearMisses,
    cleanLaps: s.cleanLaps,
    bossDamage: s.bossDamage,
    bossesDefeated: s.bossesDefeated,
    ramsByRival: s.rams,
    overtakesByRival: s.overtakes,
    finishOrder: s.finishOrder,
    fastestLapId: s.fastestLapId,
    shipId: s.shipId
  });
}

/**
 * Make finishOrder, position and dnf agree. A finish order that contains
 * every rival is authoritative; otherwise the field is simulated around the
 * reported position.
 * @param {RaceResult} result
 * @param {{ id: string }} eventLike
 * @param {string} seed
 * @returns {RaceResult}
 */
function reconcileOrder(result, eventLike, seed) {
  const order = result.finishOrder;
  if (RIVAL_IDS.every((id) => order.includes(id))) {
    const idx = order.indexOf(PLAYER_ID);
    return { ...result, position: idx + 1, dnf: idx < 0 };
  }
  return { ...result, finishOrder: simulateFieldOrder(eventLike, result.dnf ? 0 : result.position, seed) };
}

/**
 * A stored season outcome is valid when every rival appears in it.
 * @param {unknown} raw
 * @param {string} expectedEventId
 * @returns {import('./championshipCalendar.js').EventOutcome|null}
 */
function cleanOutcome(raw, expectedEventId) {
  if (!isPlainObject(raw) || raw.eventId !== expectedEventId) return null;
  const finishOrder = cleanOrder(raw.finishOrder);
  if (!RIVAL_IDS.every((id) => finishOrder.includes(id))) return null;
  const fl = raw.fastestLapId;
  return { eventId: expectedEventId, finishOrder, fastestLapId: typeof fl === 'string' && finishOrder.includes(fl) ? fl : null };
}

export class CareerState {
  /**
   * @param {string} [seed]  Career seed (A–Z, 0–9, _ and -, up to 32 chars).
   */
  constructor(seed = CAREER_TUNING.DEFAULT_SEED) {
    this.version = CAREER_SAVE_VERSION;
    this.seed = cleanSeed(seed) || CAREER_TUNING.DEFAULT_SEED;
    /** Counts seasons started, so a retried league gets fresh offers. */
    this.season = 1;
    this.leagueIndex = 0;
    this.eventIndex = 0;
    /** @type {import('./championshipCalendar.js').EventOutcome[]} */
    this.seasonResults = [];
    /** @type {SeasonRecord[]} */
    this.history = [];
    /** @type {Record<string, number>} */
    this.grudges = createGrudgeMap();
    /** @type {import('./sponsorContracts.js').SponsorContract[]} */
    this.activeContracts = [];
    /** @type {string[]} */
    this.unlocks = startingUnlocks();
    /** @type {Record<string, import('./licenceTests.js').Medal>} */
    this.licences = {};
    /** @type {Record<string, number>} */
    this.challengeProgress = {};
    this.careerComplete = false;
    this.stats = { races: 0, wins: 0, podiums: 0, creditsEarned: 0 };
    /** Notes from fromJSON() about what was repaired. Not serialised. @type {string[]} */
    this.repairs = [];
  }

  // ---------------------------------------------------------------- queries

  /** @returns {import('./championshipCalendar.js').League} */
  get league() {
    return LEAGUES[this.leagueIndex];
  }

  /** @returns {import('./championshipCalendar.js').ChampionshipEvent} */
  get currentEvent() {
    return /** @type {import('./championshipCalendar.js').ChampionshipEvent} */ (getEvent(this.leagueIndex, this.eventIndex));
  }

  /** Seed for everything generated in the current season. */
  get seasonSeed() {
    return `${this.seed}-S${this.season}`;
  }

  /** @returns {import('./championshipCalendar.js').StandingRow[]} */
  getStandings() {
    return computeStandings(this.seasonResults);
  }

  /** @returns {import('./championshipCalendar.js').StandingRow} */
  getPlayerStanding() {
    return /** @type {import('./championshipCalendar.js').StandingRow} */ (this.getStandings().find((r) => r.driverId === PLAYER_ID));
  }

  /**
   * Whether the player may start the current event in a given car.
   * @param {number} shipId
   */
  checkEntry(shipId) {
    return checkEventEntry(this.currentEvent, { licences: this.licences, shipId });
  }

  /**
   * Rival aggression for the AI grid, including grudges.
   * @returns {Record<string, number>}
   */
  rivalAggression() {
    /** @type {Record<string, number>} */
    const out = {};
    for (const id of RIVAL_IDS) out[id] = effectiveAggression(id, this.grudges[id]);
    return out;
  }

  /**
   * Radio lines before the current event from the rivals holding the biggest grudges.
   * @returns {import('./rivalPersonas.js').CommLine[]}
   */
  preRaceComms() {
    const ev = this.currentEvent;
    return [...RIVAL_IDS]
      .sort((a, b) => this.grudges[b] - this.grudges[a] || (a < b ? -1 : 1))
      .slice(0, CAREER_TUNING.PRE_RACE_COMMS)
      .map((id) => pickPreRaceLine(id, this.grudges[id], `${this.seasonSeed}|${ev.id}`, ev.circuitId))
      .filter((l) => l !== null);
  }

  // -------------------------------------------------------------- contracts

  /** Seeded sponsor offers for the current event. */
  getContractOffers() {
    return generateContractOffers(this.currentEvent, this.seasonSeed);
  }

  /**
   * Sign an offered contract for the current event.
   * @param {string} contractId
   * @returns {{ ok: boolean, reason: string }}
   */
  acceptContract(contractId) {
    if (this.activeContracts.some((c) => c.id === contractId)) return { ok: false, reason: 'already signed' };
    if (this.activeContracts.length >= CONTRACT_TUNING.MAX_ACTIVE_CONTRACTS) return { ok: false, reason: 'contract limit reached' };
    const offer = this.getContractOffers().find((o) => o.id === contractId);
    if (!offer) return { ok: false, reason: 'no such offer' };
    this.activeContracts.push(offer);
    return { ok: true, reason: '' };
  }

  /**
   * @param {string} contractId
   * @returns {boolean} whether a contract was removed
   */
  declineContract(contractId) {
    const before = this.activeContracts.length;
    this.activeContracts = this.activeContracts.filter((c) => c.id !== contractId);
    return this.activeContracts.length !== before;
  }

  // ---------------------------------------------------------------- unlocks

  /**
   * @param {number} credits  Current wallet balance.
   * @returns {import('./unlockTree.js').UnlockContext}
   */
  unlockContext(credits) {
    return { leagueIndex: this.leagueIndex, credits, licences: this.licences, unlocked: this.unlocks };
  }

  /**
   * @param {string} nodeId
   * @param {number} credits
   */
  whyLocked(nodeId, credits) {
    return whyNodeLocked(nodeId, this.unlockContext(credits));
  }

  /**
   * @param {string} nodeId
   * @param {number} credits
   */
  canUnlock(nodeId, credits) {
    return this.whyLocked(nodeId, credits).length === 0;
  }

  /**
   * Unlock a node. On success the caller deducts `cost` from the wallet.
   * @param {string} nodeId
   * @param {number} credits  Current wallet balance.
   * @returns {{ ok: boolean, cost: number, reasons: import('./unlockTree.js').LockReason[] }}
   */
  unlock(nodeId, credits) {
    const res = unlockNode(nodeId, this.unlockContext(credits));
    if (res.ok) this.unlocks = res.unlocked;
    return { ok: res.ok, cost: res.cost, reasons: res.reasons };
  }

  /**
   * @param {'car'|'circuit'|'weapon'} kind
   * @returns {Array<string|number>}
   */
  unlockedRefs(kind) {
    return this.unlocks
      .map((id) => getUnlockNode(id))
      .filter((n) => n !== null && n.kind === kind)
      .map((n) => /** @type {import('./unlockTree.js').UnlockNode} */ (n).refId);
  }

  /** @returns {number[]} CONFIG.SHIPS ids, for syncing save.unlockedShips. */
  unlockedShipIds() {
    return /** @type {number[]} */ (this.unlockedRefs('car')).sort((a, b) => a - b);
  }

  /** @returns {string[]} */
  unlockedCircuitIds() {
    return /** @type {string[]} */ (this.unlockedRefs('circuit'));
  }

  /**
   * Whether a circuit is still locked in the career unlock tree. Circuits the
   * tree does not gate are always open.
   * @param {string} circuitId
   */
  isCircuitLocked(circuitId) {
    const nodeId = `circuit:${circuitId}`;
    return getUnlockNode(nodeId) !== null && !this.unlocks.includes(nodeId);
  }

  /** @returns {string[]} WeaponId values */
  unlockedWeaponIds() {
    return /** @type {string[]} */ (this.unlockedRefs('weapon'));
  }

  /**
   * Mark nodes the player already owns (bought in the garage before the
   * career existed, or granted by the save) as unlocked, without checking
   * requirements. Unknown ids are ignored.
   * @param {Iterable<string>} nodeIds
   * @returns {string[]} ids that were added
   */
  grantOwned(nodeIds) {
    /** @type {string[]} */
    const added = [];
    for (const id of nodeIds) {
      if (typeof id === 'string' && getUnlockNode(id) && !this.unlocks.includes(id)) {
        this.unlocks.push(id);
        added.push(id);
      }
    }
    if (added.length > 0) this._applyFreeUnlocks();
    return added;
  }

  /** @returns {string[]} newly unlocked free nodes */
  _applyFreeUnlocks() {
    const added = freeUnlocksAvailable(this.unlockContext(0));
    if (added.length > 0) this.unlocks = [...this.unlocks, ...added];
    return added;
  }

  // --------------------------------------------------------------- licences

  /**
   * Store a licence test result; keeps the best medal.
   * @param {import('./licenceTests.js').LicenceEvaluation} evaluation
   * @returns {{ improved: boolean, medal: import('./licenceTests.js').Medal|null, newUnlocks: string[] }}
   */
  recordLicenceResult(evaluation) {
    const ok = isPlainObject(evaluation) && evaluation.passed === true && isMedal(evaluation.medal) && !!getLicenceTest(evaluation.testId);
    if (!ok) return { improved: false, medal: null, newUnlocks: [] };
    const prev = this.licences[evaluation.testId] || null;
    const best = /** @type {import('./licenceTests.js').Medal} */ (bestMedal(prev, evaluation.medal));
    const improved = best !== prev;
    this.licences[evaluation.testId] = best;
    return { improved, medal: best, newUnlocks: improved ? this._applyFreeUnlocks() : [] };
  }

  // ------------------------------------------------------------- challenges

  /**
   * @param {Date|number} [now]
   * @returns {Array<{ challenge: import('./challenges.js').Challenge, progress: number, complete: boolean }>}
   */
  getChallengeStatus(now = Date.now()) {
    return getActiveChallenges(now).map((challenge) => {
      const progress = this.challengeProgress[challenge.id] || 0;
      return { challenge, progress, complete: progress >= challenge.target };
    });
  }

  // ------------------------------------------------------------ race result

  /**
   * Apply a finished race to the career. The race counts as the current
   * calendar event only when its eventId, circuit and mode all match; any
   * other race is a free race that still feeds grudges and challenges.
   * @param {unknown} rawResult  RaceResult from the game (untrusted).
   * @param {Date|number} [now]  For challenge expiry.
   * @returns {RaceSummary}
   */
  applyRaceResult(rawResult, now = Date.now()) {
    const event = this.currentEvent;
    let result = normalizeRaceResult(rawResult);
    const countedAsEvent = result.eventId === event.id && result.circuitId === event.circuitId && result.modeId === event.modeId;
    const eventLike = countedAsEvent ? event : { id: `free-${this.stats.races}-${result.circuitId}-${result.modeId}` };
    result = reconcileOrder(result, eventLike, this.seasonSeed);

    /** @type {RaceSummary} */
    const summary = {
      countedAsEvent,
      eventId: countedAsEvent ? event.id : '',
      position: result.position,
      dnf: result.dnf,
      pointsEarned: 0,
      eventCredits: 0,
      contractResults: [],
      contractCredits: 0,
      challengesCompleted: [],
      challengeCredits: 0,
      trophyCredits: 0,
      creditsEarned: 0,
      grudgeDeltas: {},
      comms: [],
      seasonEnd: null,
      newUnlocks: []
    };

    // Rivals: grudges and post-race radio.
    const g = applyRaceToGrudges(this.grudges, result);
    this.grudges = g.grudges;
    summary.grudgeDeltas = g.deltas;
    const commSeed = `${this.seasonSeed}|${eventLike.id}|post`;
    const talkers = [...RIVAL_IDS].filter((id) => (result.ramsByRival[id] || 0) > 0);
    const pIdx = result.finishOrder.indexOf(PLAYER_ID);
    const neighbour = pIdx > 0 ? result.finishOrder[pIdx - 1] : pIdx === 0 ? result.finishOrder[1] : result.finishOrder[0];
    if (neighbour && !talkers.includes(neighbour)) talkers.push(neighbour);
    summary.comms = talkers
      .slice(0, CAREER_TUNING.POST_RACE_COMMS)
      .map((id) => pickPostRaceLine(id, result, commSeed))
      .filter((l) => l !== null);

    // Challenges.
    const ch = applyRaceToChallenges(getActiveChallenges(now), this.challengeProgress, result, now);
    this.challengeProgress = ch.progress;
    summary.challengesCompleted = ch.completed;
    summary.challengeCredits = ch.completed.reduce((s, c) => s + c.reward, 0);

    // Calendar event: points, payout, contracts, season end.
    if (countedAsEvent) {
      const before = this.getPlayerStanding().points;
      this.seasonResults.push({ eventId: event.id, finishOrder: result.finishOrder, fastestLapId: result.fastestLapId });
      summary.pointsEarned = this.getPlayerStanding().points - before;
      summary.eventCredits = eventPayout(event, result.position);
      const settled = settleContracts(this.activeContracts, result);
      summary.contractResults = settled.results;
      summary.contractCredits = settled.totalCredits;
      this.activeContracts = [];
      this.eventIndex++;
      if (this.eventIndex >= EVENTS_PER_LEAGUE) {
        const leagueBefore = this.league;
        const standings = this.getStandings();
        const promotion = evaluatePromotion(standings, this.leagueIndex);
        const playerRow = /** @type {import('./championshipCalendar.js').StandingRow} */ (standings.find((r) => r.driverId === PLAYER_ID));
        if (promotion.champion) summary.trophyCredits = leagueBefore.trophyReward;
        this.history.push({ leagueId: leagueBefore.id, season: this.season, position: promotion.position, points: playerRow.points, promoted: promotion.promoted });
        if (this.history.length > CAREER_TUNING.MAX_HISTORY) this.history.splice(0, this.history.length - CAREER_TUNING.MAX_HISTORY);
        if (promotion.careerComplete) this.careerComplete = true;
        this.leagueIndex = promotion.nextLeagueIndex;
        this.eventIndex = 0;
        this.seasonResults = [];
        this.season++;
        summary.seasonEnd = { leagueId: leagueBefore.id, standings, promotion };
      }
    }

    summary.newUnlocks = this._applyFreeUnlocks();
    summary.creditsEarned = summary.eventCredits + summary.contractCredits + summary.challengeCredits + summary.trophyCredits;

    this.stats.races++;
    if (!result.dnf && result.position === 1) this.stats.wins++;
    if (!result.dnf && result.position >= 1 && result.position <= 3) this.stats.podiums++;
    this.stats.creditsEarned += summary.creditsEarned;
    return summary;
  }

  // ---------------------------------------------------------- serialisation

  /** Plain data for the save file. Contracts are stored by id only. */
  toJSON() {
    return {
      version: this.version,
      seed: this.seed,
      season: this.season,
      leagueIndex: this.leagueIndex,
      eventIndex: this.eventIndex,
      seasonResults: this.seasonResults.map((o) => ({ eventId: o.eventId, finishOrder: [...o.finishOrder], fastestLapId: o.fastestLapId || null })),
      history: this.history.map((h) => ({ ...h })),
      grudges: { ...this.grudges },
      activeContracts: this.activeContracts.map((c) => c.id),
      unlocks: [...this.unlocks],
      licences: { ...this.licences },
      challengeProgress: { ...this.challengeProgress },
      careerComplete: this.careerComplete,
      stats: { ...this.stats }
    };
  }

  /**
   * Rebuild a career from untrusted data, repairing anything invalid.
   * Never throws; `state.repairs` lists what was changed.
   * @param {unknown} raw
   * @param {Date|number} [now]  For pruning expired challenge progress.
   * @param {{ owned?: Iterable<string> }} [options]  `owned`: node ids the
   *   player owns outside the career (garage purchases); they are always kept.
   * @returns {CareerState}
   */
  static fromJSON(raw, now = Date.now(), options = {}) {
    const owned = options && options.owned ? [...options.owned] : [];
    if (!isPlainObject(raw)) {
      const fresh = new CareerState();
      fresh.grantOwned(owned);
      fresh.repairs.push('save was not an object; started a new career');
      return fresh;
    }
    const seed = cleanSeed(raw.seed);
    const s = new CareerState(seed || undefined);
    const fix = (/** @type {string} */ msg) => s.repairs.push(msg);
    if (raw.version !== CAREER_SAVE_VERSION) fix(`version ${['number', 'string'].includes(typeof raw.version) ? raw.version : typeof raw.version} read as ${CAREER_SAVE_VERSION}`);
    if (!seed) fix('invalid seed replaced');

    s.season = toInt(raw.season, 1, CAREER_TUNING.MAX_SEASON, 1);
    if (s.season !== raw.season) fix('season repaired');

    // History first: it bounds which leagues can have been reached.
    const leagueIdx = new Map(LEAGUES.map((l) => [l.id, l.index]));
    if (Array.isArray(raw.history)) {
      for (const h of raw.history.slice(-CAREER_TUNING.MAX_HISTORY)) {
        if (!isPlainObject(h) || typeof h.leagueId !== 'string' || !leagueIdx.has(h.leagueId)) {
          fix('dropped invalid history entry');
          continue;
        }
        s.history.push({
          leagueId: h.leagueId,
          season: toInt(h.season, 1, CAREER_TUNING.MAX_SEASON, 1),
          position: toInt(h.position, 1, GRID_SIZE, GRID_SIZE),
          points: toCount(h.points),
          promoted: h.promoted === true && /** @type {number} */ (leagueIdx.get(h.leagueId)) < LEAGUE_COUNT - 1
        });
      }
    } else if (raw.history !== undefined) fix('history replaced');

    const reachable = s.history.reduce((max, h) => (h.promoted ? Math.max(max, /** @type {number} */ (leagueIdx.get(h.leagueId)) + 1) : max), 0);
    const wantLeague = toInt(raw.leagueIndex, 0, LEAGUE_COUNT - 1, 0);
    s.leagueIndex = Math.min(wantLeague, reachable);
    if (s.leagueIndex !== raw.leagueIndex) fix(`league index set to ${s.leagueIndex}`);

    const finalLeague = LEAGUES[LEAGUE_COUNT - 1];
    s.careerComplete = raw.careerComplete === true && s.history.some((h) => h.leagueId === finalLeague.id && h.position === 1);
    if (s.careerComplete !== (raw.careerComplete === true)) fix('career completion flag cleared');

    // Season results must follow the league's calendar in order.
    if (Array.isArray(raw.seasonResults)) {
      const events = s.league.events;
      for (let i = 0; i < Math.min(raw.seasonResults.length, EVENTS_PER_LEAGUE - 1); i++) {
        const outcome = cleanOutcome(raw.seasonResults[i], events[i].id);
        if (!outcome) break;
        s.seasonResults.push(outcome);
      }
      if (s.seasonResults.length !== raw.seasonResults.length) fix('season results truncated');
    } else if (raw.seasonResults !== undefined) fix('season results replaced');
    s.eventIndex = s.seasonResults.length;
    if (s.eventIndex !== raw.eventIndex) fix(`event index set to ${s.eventIndex}`);

    s.grudges = sanitizeGrudges(raw.grudges);

    if (isPlainObject(raw.licences)) {
      const lic = raw.licences;
      for (const id of LICENCE_IDS) {
        if (Object.prototype.hasOwnProperty.call(lic, id) && isMedal(lic[id])) s.licences[id] = /** @type {any} */ (lic[id]);
      }
    }

    // Unlocks: keep known nodes whose progress requirements hold (prices are
    // assumed paid), applied to a fixed point so prerequisite order is irrelevant.
    const wanted = new Set(Array.isArray(raw.unlocks) ? raw.unlocks.filter((id) => typeof id === 'string') : []);
    s.grantOwned(owned);
    const kept = new Set(s.unlocks);
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of wanted) {
        if (kept.has(id) || !getUnlockNode(id)) continue;
        if (requirementsMetIgnoringCredits(id, { leagueIndex: s.leagueIndex, credits: 0, licences: s.licences, unlocked: kept })) {
          kept.add(id);
          changed = true;
        }
      }
    }
    const dropped = [...wanted].filter((id) => !kept.has(id));
    if (dropped.length > 0) fix(`dropped unlocks: ${dropped.slice(0, 8).join(', ')}`);
    s.unlocks = [...kept];
    s._applyFreeUnlocks();

    s.activeContracts = repairContracts(raw.activeContracts, s.currentEvent, s.seasonSeed);
    if (Array.isArray(raw.activeContracts) && s.activeContracts.length !== raw.activeContracts.length) fix('dropped invalid contracts');

    s.challengeProgress = sanitizeChallengeProgress(raw.challengeProgress, now);

    const st = isPlainObject(raw.stats) ? raw.stats : {};
    const races = toCount(st.races);
    s.stats = {
      races,
      wins: Math.min(races, toCount(st.wins)),
      podiums: Math.min(races, toCount(st.podiums)),
      creditsEarned: toInt(st.creditsEarned, 0, Number.MAX_SAFE_INTEGER, 0)
    };
    return s;
  }
}
