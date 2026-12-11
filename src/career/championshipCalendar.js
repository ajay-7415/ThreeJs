// @ts-check
/**
 * CYBERDRIVE 2099 — Championship Calendar (career leagues).
 * 4 leagues × 6 events. League 0 is a new rookie series; leagues 1–3 are the
 * existing CONFIG.CHAMPIONSHIP_CUPS (name, difficulty, circuits, trophy reward).
 * Each event = circuit (CIRCUIT_REGISTRY) + mode (GAME_MODE_SPECS) + laps +
 * entry requirements + rewards. Points come from
 * CONFIG.SCORING.GRAND_PRIX_POINTS_TABLE and credit payouts from
 * CONFIG.SCORING.GRAND_PRIX_CREDIT_REWARDS.
 *
 * GEMINI.md §4.3: every league walks the calibration → velocity → hyper →
 * overdrive arc with a breather event after the peak, and AI skill scales
 * with league difficulty and event intensity.
 */

import { CONFIG, GameModeId } from '../config/constants.js';
import { CIRCUIT_REGISTRY } from '../track/circuitRegistry.js';
import { GAME_MODE_SPECS } from '../modes/gameModes.js';
import { LicenceId, LICENCE_IDS, hasLicence } from './licenceTests.js';
import { PLAYER_ID, deepFreeze, makeRng, roundTo, toInt } from './careerUtil.js';

/**
 * @typedef {Object} EventRequirements
 * @property {string[]} licences     Licence ids needed (bronze or better).
 * @property {number} minCarRating   Minimum ship rating (see shipRating), 0 = any car.
 */

/**
 * @typedef {Object} EventRewards
 * @property {number[]} creditsByPosition  Credits for P1..P12.
 */

/**
 * @typedef {'calibration'|'velocity'|'hyper'|'overdrive'} ArcPhase
 */

/**
 * @typedef {Object} ChampionshipEvent
 * @property {string} id               Unique, e.g. "rookie-3".
 * @property {number} leagueIndex
 * @property {number} eventIndex       0..5 within the league.
 * @property {string} name
 * @property {string} circuitId
 * @property {string} modeId           GameModeId.
 * @property {number} laps             0 for modes without laps.
 * @property {number} sectors          Endless sectors to clear (0 for other modes).
 * @property {ArcPhase} arcPhase
 * @property {number} intensity        0..1 within the league arc.
 * @property {boolean} breather
 * @property {number} aiSkillScale     Multiplier for rival skill.
 * @property {EventRequirements} requirements
 * @property {EventRewards} rewards
 */

/**
 * @typedef {Object} League
 * @property {number} index
 * @property {string} id
 * @property {string|null} cupId      CONFIG.CHAMPIONSHIP_CUPS id, if built on one.
 * @property {string} name
 * @property {string} desc
 * @property {number} difficulty
 * @property {number} trophyReward     Credits for winning the league title.
 * @property {number} promoteTopN      Championship positions that earn promotion.
 * @property {ChampionshipEvent[]} events
 */

/**
 * Result of one event for the whole field (stored per season).
 * @typedef {Object} EventOutcome
 * @property {string} eventId
 * @property {string[]} finishOrder    Driver ids, winner first; DNF drivers omitted.
 * @property {string|null} [fastestLapId]
 */

/**
 * @typedef {Object} StandingRow
 * @property {string} driverId
 * @property {number} rank            1-based championship position.
 * @property {number} points
 * @property {number} wins
 * @property {number} podiums
 * @property {number[]} finishes      finishes[p-1] = number of P(p) results.
 * @property {number} lastFinish      Position in the most recent event (0 = DNF / none).
 */

/**
 * @typedef {Object} PromotionResult
 * @property {number} position
 * @property {boolean} promoted
 * @property {boolean} champion
 * @property {boolean} careerComplete  Won the final league.
 * @property {number} nextLeagueIndex
 */

/** Tunables for the calendar (GEMINI.md §2: no scattered magic numbers). */
export const CALENDAR_TUNING = deepFreeze({
  EVENTS_PER_LEAGUE: 6,
  /** Extra championship point for the fastest lap, if the driver scored. */
  FASTEST_LAP_BONUS: 1,
  /** Positions that earn promotion from leagues 0..2. */
  PROMOTE_TOP_N: 3,
  /** Final-league title requires P1. */
  TITLE_TOP_N: 1,
  /** AI skill multiplier = difficulty × (BASE + intensity × SPAN). */
  AI_SKILL_BASE: 0.92,
  AI_SKILL_SPAN: 0.1,
  /** Per-event payout multiplier for each league. */
  LEAGUE_PAYOUT: [0.7, 1.0, 1.35, 1.75],
  /** Rookie league data (leagues 1..3 come from CONFIG.CHAMPIONSHIP_CUPS). */
  ROOKIE: {
    id: 'rookie',
    name: 'GRIDLINE ROOKIE SERIES',
    desc: 'Short street races to earn your first licences and a works seat.',
    difficulty: 0.85,
    trophyReward: 800
  },
  /** Field-order simulation noise (std dev on skill) for solo modes. */
  FIELD_SIM_NOISE: 0.035
});

/** Arc template shared by every league (index = event index). */
const ARC = /** @type {const} */ ([
  { arcPhase: 'calibration', intensity: 0.2, breather: false },
  { arcPhase: 'velocity', intensity: 0.4, breather: false },
  { arcPhase: 'velocity', intensity: 0.55, breather: false },
  { arcPhase: 'hyper', intensity: 0.8, breather: false },
  { arcPhase: 'hyper', intensity: 0.5, breather: true },
  { arcPhase: 'overdrive', intensity: 1.0, breather: false }
]);

const GP = GameModeId.GRAND_PRIX;
const TT = GameModeId.TIME_TRIAL;
const EN = GameModeId.OVERDRIVE_ENDLESS;
const BG = GameModeId.BOSS_GAUNTLET;

/**
 * Event rows per league: [name, circuitId, modeId, laps|sectors, licences[], minCarRating].
 * @type {ReadonlyArray<ReadonlyArray<[string, string, string, number, string[], number]>>}
 */
const EVENT_ROWS = [
  [
    ['FIRST LIGHT SPRINT', 'neo_tokyo', GP, 2, [], 0],
    ['TWILIGHT HOT LAP', 'neo_tokyo', TT, 2, [], 0],
    ['MONSOON QUALIFIER', 'shibuya_rainstorm', GP, 2, [LicenceId.STEER], 0],
    ['FOUNDRY DASH', 'crimson_forge', GP, 3, [LicenceId.STEER], 0],
    ['RAINLINE TIME ATTACK', 'shibuya_rainstorm', TT, 2, [], 0],
    ['ROOKIE SERIES FINAL', 'neo_tokyo', GP, 3, [LicenceId.STEER, LicenceId.BOOST], 0]
  ],
  [
    ['HORIZON OPENER', 'neo_tokyo', GP, 3, [LicenceId.BOOST], 0],
    ['TYPHOON GRAND PRIX', 'shibuya_rainstorm', GP, 3, [LicenceId.DRIFT], 0],
    ['MAGMA HOT LAP', 'crimson_forge', TT, 2, [], 0],
    ['VIADUCT SHOOTOUT', 'crimson_forge', EN, 2, [LicenceId.WEAPONS], 0],
    ['NEON NIGHT ATTACK', 'neo_tokyo', TT, 2, [], 0],
    ['HORIZON CUP DECIDER', 'crimson_forge', GP, 4, [LicenceId.DRIFT], 84]
  ],
  [
    ['MAINFRAME OPENER', 'quantum_matrix', GP, 3, [LicenceId.AIR], 84],
    ['GLACIER HOT LAP', 'cryo_vault', TT, 2, [], 84],
    ['BLACK ICE GRAND PRIX', 'cryo_vault', GP, 3, [LicenceId.DRIFT], 84],
    ['ULTRAVIOLET SIEGE', 'cyber_overdrive', EN, 3, [LicenceId.WEAPONS], 84],
    ['CORKSCREW TIME ATTACK', 'quantum_matrix', TT, 2, [], 84],
    ['OVERRIDE CUP DECIDER', 'cyber_overdrive', GP, 4, [LicenceId.AIR], 85]
  ],
  [
    ['ORBITAL OPENER', 'helios_orbital', GP, 3, [LicenceId.AIR], 85],
    ['SKYWAY GRAND PRIX', 'cyber_overdrive', GP, 3, [], 85],
    ['MAG-LEV HOT LAP', 'helios_orbital', TT, 2, [], 85],
    ['EVENT HORIZON RUN', 'omega_singularity', EN, 3, [LicenceId.WEAPONS], 86],
    ['SINGULARITY TIME ATTACK', 'omega_singularity', TT, 2, [], 86],
    ['TITAN GAUNTLET FINALE', 'omega_singularity', BG, 0, [LicenceId.WEAPONS, LicenceId.AIR], 86]
  ]
];

/** Drivers on the grid: every CONFIG.AI_RIVALS id plus the player. */
export const RIVAL_IDS = Object.freeze(CONFIG.AI_RIVALS.map((r) => r.id));
export const GRID_DRIVER_IDS = Object.freeze([PLAYER_ID, ...RIVAL_IDS]);
export const GRID_SIZE = GRID_DRIVER_IDS.length;

/**
 * Average of a ship's four headline stats (CONFIG.SHIPS).
 * @param {number} shipId
 * @returns {number} 0 for an unknown ship
 */
export function shipRating(shipId) {
  const ship = CONFIG.SHIPS.find((s) => s.id === shipId);
  if (!ship) return 0;
  return (ship.speed + ship.accel + ship.shield + ship.agility) / 4;
}

/**
 * Championship points for a 1-based finishing position (0 for DNF / out of range).
 * @param {number} position
 * @returns {number}
 */
export function pointsForPosition(position) {
  const table = CONFIG.SCORING.GRAND_PRIX_POINTS_TABLE;
  if (!Number.isInteger(position) || position < 1 || position > table.length) return 0;
  return table[position - 1];
}

/**
 * @param {number} leagueIndex
 * @param {string} modeId
 * @returns {number[]}
 */
function buildCreditTable(leagueIndex, modeId) {
  const base = CONFIG.SCORING.GRAND_PRIX_CREDIT_REWARDS;
  const gpBase = GAME_MODE_SPECS[GameModeId.GRAND_PRIX].creditRewardBase;
  const modeScale = /** @type {any} */ (GAME_MODE_SPECS)[modeId].creditRewardBase / gpBase;
  const leagueScale = CALENDAR_TUNING.LEAGUE_PAYOUT[leagueIndex];
  return base.map((c) => roundTo(c * modeScale * leagueScale, 10));
}

/** @returns {League[]} */
function buildLeagues() {
  const cups = CONFIG.CHAMPIONSHIP_CUPS;
  const leagueMeta = [
    { ...CALENDAR_TUNING.ROOKIE, cupId: null },
    ...cups.map((cup) => ({
      id: cup.id.replace(/_cup$/, ''),
      cupId: cup.id,
      name: cup.name,
      desc: cup.desc,
      difficulty: cup.difficulty,
      trophyReward: cup.trophyReward
    }))
  ];
  return leagueMeta.map((meta, leagueIndex) => {
    const isFinal = leagueIndex === leagueMeta.length - 1;
    const events = EVENT_ROWS[leagueIndex].map((row, eventIndex) => {
      const [name, circuitId, modeId, count, licences, minCarRating] = row;
      const arc = ARC[eventIndex];
      const hasLaps = /** @type {any} */ (GAME_MODE_SPECS)[modeId].hasLaps;
      return {
        id: `${meta.id}-${eventIndex + 1}`,
        leagueIndex,
        eventIndex,
        name,
        circuitId,
        modeId,
        laps: hasLaps ? count : 0,
        sectors: modeId === GameModeId.OVERDRIVE_ENDLESS ? count : 0,
        arcPhase: arc.arcPhase,
        intensity: arc.intensity,
        breather: arc.breather,
        aiSkillScale:
          Math.round(meta.difficulty * (CALENDAR_TUNING.AI_SKILL_BASE + arc.intensity * CALENDAR_TUNING.AI_SKILL_SPAN) * 1000) / 1000,
        requirements: { licences: [...licences], minCarRating },
        rewards: { creditsByPosition: buildCreditTable(leagueIndex, modeId) }
      };
    });
    return {
      index: leagueIndex,
      id: meta.id,
      cupId: meta.cupId,
      name: meta.name,
      desc: meta.desc,
      difficulty: meta.difficulty,
      trophyReward: meta.trophyReward,
      promoteTopN: isFinal ? CALENDAR_TUNING.TITLE_TOP_N : CALENDAR_TUNING.PROMOTE_TOP_N,
      events
    };
  });
}

/** @type {ReadonlyArray<League>} */
export const LEAGUES = deepFreeze(buildLeagues());
export const LEAGUE_COUNT = LEAGUES.length;
export const EVENTS_PER_LEAGUE = CALENDAR_TUNING.EVENTS_PER_LEAGUE;

/**
 * @param {number} leagueIndex
 * @returns {League|null}
 */
export function getLeague(leagueIndex) {
  return LEAGUES[leagueIndex] || null;
}

/**
 * @param {number} leagueIndex
 * @param {number} eventIndex
 * @returns {ChampionshipEvent|null}
 */
export function getEvent(leagueIndex, eventIndex) {
  const league = LEAGUES[leagueIndex];
  return (league && league.events[eventIndex]) || null;
}

/**
 * @param {string} eventId
 * @returns {ChampionshipEvent|null}
 */
export function getEventById(eventId) {
  for (const league of LEAGUES) {
    for (const ev of league.events) if (ev.id === eventId) return ev;
  }
  return null;
}

/**
 * Lowest league index that races on each circuit (used by the unlock tree).
 * @returns {Record<string, number>}
 */
export function firstLeagueByCircuit() {
  /** @type {Record<string, number>} */
  const out = {};
  for (const league of LEAGUES) {
    for (const ev of league.events) {
      if (!(ev.circuitId in out)) out[ev.circuitId] = league.index;
    }
  }
  return out;
}

/**
 * Credits paid for finishing an event at `position` (0 for DNF).
 * @param {ChampionshipEvent} event
 * @param {number} position
 * @returns {number}
 */
export function eventPayout(event, position) {
  const table = event.rewards.creditsByPosition;
  if (!Number.isInteger(position) || position < 1 || position > table.length) return 0;
  return table[position - 1];
}

/**
 * Whether the player may enter an event.
 * @param {ChampionshipEvent} event
 * @param {{ licences?: Record<string, string>, shipId?: number }} ctx
 * @returns {{ ok: boolean, reasons: string[] }}
 */
export function checkEventEntry(event, ctx) {
  /** @type {string[]} */
  const reasons = [];
  for (const id of event.requirements.licences) {
    if (!hasLicence(ctx.licences, id)) reasons.push(`needs the ${id} licence`);
  }
  if (event.requirements.minCarRating > 0) {
    const rating = shipRating(typeof ctx.shipId === 'number' ? ctx.shipId : -1);
    if (rating < event.requirements.minCarRating) {
      reasons.push(`needs a car rated ${event.requirements.minCarRating}+ (this one is ${rating.toFixed(1)})`);
    }
  }
  return { ok: reasons.length === 0, reasons };
}

/**
 * Deterministic full-field finish order for events where the game only
 * reports the player's position (time trial, gauntlet, endless) or the
 * reported order is incomplete. Rivals are ranked by skill plus seeded noise;
 * the player is inserted at `playerPosition` (omitted when 0 = DNF).
 * @param {ChampionshipEvent|{ id: string }} event
 * @param {number} playerPosition
 * @param {string} seed
 * @returns {string[]}
 */
export function simulateFieldOrder(event, playerPosition, seed) {
  const rng = makeRng('FIELD', seed, event.id);
  const scored = CONFIG.AI_RIVALS.map((r) => ({ id: r.id, score: r.skill + rng.gaussian(0, CALENDAR_TUNING.FIELD_SIM_NOISE) }));
  scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  const order = scored.map((r) => r.id);
  const pos = toInt(playerPosition, 0, GRID_SIZE, 0);
  if (pos > 0) order.splice(pos - 1, 0, PLAYER_ID);
  return order;
}

/**
 * Championship standings with tie-breaks: points, then countback (most wins,
 * then most P2s, …), then the better finish in the most recent event, then
 * driver id (so the order is always deterministic).
 * @param {ReadonlyArray<EventOutcome>} outcomes  Events of one season, in order.
 * @param {ReadonlyArray<string>} [driverIds]     Defaults to the full grid.
 * @returns {StandingRow[]}
 */
export function computeStandings(outcomes, driverIds = GRID_DRIVER_IDS) {
  /** @type {Map<string, StandingRow>} */
  const rows = new Map();
  for (const id of driverIds) {
    rows.set(id, { driverId: id, rank: 0, points: 0, wins: 0, podiums: 0, finishes: new Array(GRID_SIZE).fill(0), lastFinish: 0 });
  }
  for (const outcome of outcomes) {
    for (const row of rows.values()) row.lastFinish = 0;
    const order = Array.isArray(outcome.finishOrder) ? outcome.finishOrder : [];
    const seen = new Set();
    order.forEach((id, i) => {
      const row = rows.get(id);
      if (!row || seen.has(id)) return;
      seen.add(id);
      const pos = i + 1;
      const pts = pointsForPosition(pos);
      row.points += pts;
      if (pos <= row.finishes.length) row.finishes[pos - 1]++;
      if (pos === 1) row.wins++;
      if (pos <= 3) row.podiums++;
      row.lastFinish = pos;
      if (outcome.fastestLapId === id && pts > 0) row.points += CALENDAR_TUNING.FASTEST_LAP_BONUS;
    });
  }
  const list = [...rows.values()];
  list.sort((a, b) => {
    if (a.points !== b.points) return b.points - a.points;
    for (let p = 0; p < a.finishes.length; p++) {
      if (a.finishes[p] !== b.finishes[p]) return b.finishes[p] - a.finishes[p];
    }
    const la = a.lastFinish || Infinity;
    const lb = b.lastFinish || Infinity;
    if (la !== lb) return la - lb;
    return a.driverId < b.driverId ? -1 : a.driverId > b.driverId ? 1 : 0;
  });
  list.forEach((row, i) => {
    row.rank = i + 1;
  });
  return list;
}

/**
 * League promotion rules: finish in the top `promoteTopN` of the standings
 * to move up; in the final league P1 wins the title and completes the career.
 * @param {ReadonlyArray<StandingRow>} standings
 * @param {number} leagueIndex
 * @param {string} [driverId]
 * @returns {PromotionResult}
 */
export function evaluatePromotion(standings, leagueIndex, driverId = PLAYER_ID) {
  const league = getLeague(leagueIndex);
  const row = standings.find((r) => r.driverId === driverId);
  const position = row ? row.rank : GRID_SIZE;
  const isFinal = leagueIndex === LEAGUE_COUNT - 1;
  const qualifies = !!league && position <= league.promoteTopN;
  return {
    position,
    champion: position === 1,
    promoted: qualifies && !isFinal,
    careerComplete: qualifies && isFinal,
    nextLeagueIndex: qualifies && !isFinal ? leagueIndex + 1 : leagueIndex
  };
}

/**
 * Check the calendar data against the registries it references.
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateCalendar() {
  /** @type {string[]} */
  const errors = [];
  const ids = new Set();
  const circuitIds = new Set(CIRCUIT_REGISTRY.map((c) => c.id));
  if (LEAGUES.length !== 4) errors.push(`expected 4 leagues, found ${LEAGUES.length}`);
  for (const league of LEAGUES) {
    if (league.events.length !== EVENTS_PER_LEAGUE) errors.push(`${league.id}: ${league.events.length} events`);
    for (const ev of league.events) {
      if (ids.has(ev.id)) errors.push(`duplicate event id ${ev.id}`);
      ids.add(ev.id);
      const spec = /** @type {any} */ (GAME_MODE_SPECS)[ev.modeId];
      if (!circuitIds.has(ev.circuitId)) errors.push(`${ev.id}: unknown circuit ${ev.circuitId}`);
      if (!spec) errors.push(`${ev.id}: unknown mode ${ev.modeId}`);
      else if (spec.hasLaps !== ev.laps > 0) errors.push(`${ev.id}: laps ${ev.laps} do not fit mode ${ev.modeId}`);
      for (const lic of ev.requirements.licences) {
        if (!LICENCE_IDS.includes(lic)) errors.push(`${ev.id}: unknown licence ${lic}`);
      }
      if (ev.rewards.creditsByPosition.length !== GRID_SIZE) errors.push(`${ev.id}: credit table size`);
    }
  }
  return { ok: errors.length === 0, errors };
}
