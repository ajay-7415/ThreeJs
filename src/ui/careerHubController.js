// @ts-check
/**
 * CYBERDRIVE 2099 — Career Hub controller (no DOM).
 * Builds the hub's view model from the live CareerState and the wallet, and
 * performs the hub's actions (race, licence test, contracts, unlocks). The
 * DOM view (careerHub.js) only renders what this produces, so all hub logic
 * is unit-testable without a browser. Also holds the pure keyboard/gamepad
 * navigation mapping (GEMINI.md §4.4 / §8).
 */

import { CIRCUIT_REGISTRY } from '../track/circuitRegistry.js';
import { GAME_MODE_SPECS } from '../modes/gameModes.js';
import { CONFIG } from '../config/constants.js';
import { LEAGUE_COUNT, EVENTS_PER_LEAGUE } from '../career/championshipCalendar.js';
import { CONTRACT_TUNING } from '../career/sponsorContracts.js';
import { LICENCE_TESTS } from '../career/licenceTests.js';
import { UNLOCK_NODES } from '../career/unlockTree.js';
import { getNemesis } from '../career/rivalPersonas.js';
import { PLAYER_ID } from '../career/careerState.js';

/** @typedef {import('../career/careerState.js').CareerState} CareerState */
/** @typedef {import('../career/careerState.js').RaceSummary} RaceSummary */

/**
 * Config passed to onStartEvent when the player presses RACE.
 * @typedef {Object} CareerEventLaunch
 * @property {'career-event'} kind
 * @property {string} eventId
 * @property {string} circuitId
 * @property {string} modeId
 * @property {number} laps
 * @property {number} sectors
 * @property {number} aiSkillScale
 * @property {string} seed
 * @property {Record<string, number>} rivalAggression
 * @property {number} shipId
 */

/**
 * Config passed to onStartEvent when the player presses TAKE TEST.
 * @typedef {Object} LicenceLaunch
 * @property {'licence'} kind
 * @property {string} testId
 * @property {string} circuitId
 * @property {number} timeLimitSec
 * @property {import('../career/licenceTests.js').LicenceObjective} objective
 * @property {{ bronze: number, silver: number, gold: number }} thresholds
 * @property {string} seed
 * @property {number} shipId
 */

/**
 * @typedef {Object} HubDeps
 * @property {() => CareerState} getCareer
 * @property {() => number} getCredits
 * @property {(nodeId: string) => { ok: boolean, cost: number, reasons: Array<{ code: string, message: string }> }} purchaseUnlock
 * @property {(career: CareerState) => void} persist
 * @property {() => number} getShipId
 * @property {(config: CareerEventLaunch|LicenceLaunch) => void} onStartEvent
 * @property {() => number} [now]
 */

/** @typedef {{ ok: boolean, message: string }} ActionResult */

const MEDAL_LABEL = /** @type {Record<string, string>} */ ({ bronze: 'BRONZE', silver: 'SILVER', gold: 'GOLD' });
const KIND_LABEL = /** @type {Record<string, string>} */ ({ car: 'CARS', circuit: 'CIRCUITS', weapon: 'WEAPONS' });

/**
 * @param {string} driverId
 * @returns {{ name: string, callsign: string }}
 */
export function driverLabel(driverId) {
  if (driverId === PLAYER_ID) return { name: 'YOU', callsign: 'PLAYER' };
  const rival = CONFIG.AI_RIVALS.find((r) => r.id === driverId);
  return rival ? { name: rival.name, callsign: rival.callsign } : { name: driverId, callsign: driverId };
}

/**
 * "3 LAPS", "2 SECTORS" or "4 BOSSES".
 * @param {{ modeId: string, laps: number, sectors: number }} ev
 * @returns {string}
 */
export function formatRaceLength(ev) {
  if (ev.laps > 0) return `${ev.laps} LAP${ev.laps === 1 ? '' : 'S'}`;
  if (ev.sectors > 0) return `${ev.sectors} SECTOR${ev.sectors === 1 ? '' : 'S'}`;
  const spec = /** @type {any} */ (GAME_MODE_SPECS)[ev.modeId];
  const bosses = spec && Array.isArray(spec.bossOrder) ? spec.bossOrder.length : 0;
  return bosses > 0 ? `${bosses} BOSSES` : 'SINGLE RUN';
}

/**
 * Countdown text: "5h 03m", "2d 04h", "4m 09s".
 * @param {number} ms
 * @returns {string}
 */
export function formatCountdown(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  if (s === 0) return 'EXPIRED';
  if (d > 0) return `${d}d ${pad(h)}h`;
  if (h > 0) return `${h}h ${pad(m)}m`;
  return `${m}m ${pad(s % 60)}s`;
}

/**
 * @param {number} n
 * @returns {string}
 */
export function formatCredits(n) {
  return `${Math.round(n).toLocaleString('en-US')} CR`;
}

export class CareerHubController {
  /** @param {HubDeps} deps */
  constructor(deps) {
    this.deps = deps;
    /** Last status message, for an aria-live region. */
    this.status = '';
    /** @type {Set<() => void>} */
    this._listeners = new Set();
  }

  /** @returns {number} */
  now() {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  /**
   * @param {() => void} fn
   * @returns {() => void} unsubscribe
   */
  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  /** @param {string} message */
  _changed(message) {
    this.status = message;
    for (const fn of this._listeners) fn();
  }

  // ------------------------------------------------------------ view model

  buildView() {
    const career = this.deps.getCareer();
    const credits = this.deps.getCredits();
    const now = this.now();
    const league = career.league;
    const ev = career.currentEvent;
    const circuit = CIRCUIT_REGISTRY.find((c) => c.id === ev.circuitId);
    const spec = /** @type {any} */ (GAME_MODE_SPECS)[ev.modeId];
    const standings = career.getStandings();
    const me = standings.find((r) => r.driverId === PLAYER_ID);
    const entry = career.checkEntry(this.deps.getShipId());

    const requirements = [
      ...ev.requirements.licences.map((id) => ({
        label: `${id.toUpperCase()} LICENCE`,
        met: Object.prototype.hasOwnProperty.call(career.licences, id)
      }))
    ];
    if (ev.requirements.minCarRating > 0) {
      requirements.push({
        label: `CAR RATING ${ev.requirements.minCarRating}+`,
        met: !entry.reasons.some((r) => r.startsWith('needs a car'))
      });
    }

    const offers = career.getContractOffers();
    const signedIds = new Set(career.activeContracts.map((c) => c.id));
    const slotsFull = career.activeContracts.length >= CONTRACT_TUNING.MAX_ACTIVE_CONTRACTS;

    const nemesisId = getNemesis(career.grudges);
    const topGrudges = Object.keys(career.grudges)
      .filter((id) => career.grudges[id] > 0)
      .sort((a, b) => career.grudges[b] - career.grudges[a])
      .slice(0, 3)
      .map((id) => ({ rivalId: id, ...driverLabel(id), grudge: Math.round(career.grudges[id]) }));

    const unlockCtxCredits = credits;
    const groups = ['car', 'circuit', 'weapon'].map((kind) => ({
      kind,
      label: KIND_LABEL[kind],
      items: UNLOCK_NODES.filter((n) => n.kind === kind).map((n) => {
        const reasons = career.whyLocked(n.id, unlockCtxCredits);
        const unlocked = career.unlocks.includes(n.id);
        return {
          id: n.id,
          name: n.name,
          unlocked,
          cost: n.requires.credits,
          canUnlock: !unlocked && reasons.length === 0,
          reasons: unlocked ? [] : reasons.map((r) => r.message)
        };
      })
    }));

    return {
      credits,
      status: this.status,
      header: {
        leagueName: league.name,
        leagueDesc: league.desc,
        leagueNumber: league.index + 1,
        leagueCount: LEAGUE_COUNT,
        season: career.season,
        eventNumber: career.eventIndex + 1,
        eventCount: EVENTS_PER_LEAGUE,
        careerComplete: career.careerComplete,
        playerRank: me ? me.rank : 0,
        playerPoints: me ? me.points : 0
      },
      event: {
        id: ev.id,
        name: ev.name,
        circuitId: ev.circuitId,
        circuitName: circuit ? circuit.name : ev.circuitId,
        circuitCode: circuit ? circuit.code : '',
        modeId: ev.modeId,
        modeName: spec ? spec.name : ev.modeId,
        length: formatRaceLength(ev),
        arcPhase: ev.arcPhase.toUpperCase(),
        breather: ev.breather,
        requirements,
        entryOk: entry.ok,
        entryReasons: entry.reasons,
        rewards: ev.rewards.creditsByPosition.slice(0, 3).map((c, i) => ({ label: `P${i + 1}`, credits: c })),
        trophyReward: league.trophyReward,
        promoteTopN: league.promoteTopN
      },
      standings: standings.map((row) => ({
        rank: row.rank,
        driverId: row.driverId,
        ...driverLabel(row.driverId),
        points: row.points,
        wins: row.wins,
        isPlayer: row.driverId === PLAYER_ID,
        promotionZone: row.rank <= league.promoteTopN
      })),
      contracts: {
        slotsUsed: career.activeContracts.length,
        slotsMax: CONTRACT_TUNING.MAX_ACTIVE_CONTRACTS,
        offers: offers.map((o) => ({
          id: o.id,
          sponsorName: o.sponsorName,
          description: o.description,
          payout: o.payout,
          stretch: o.stretchTarget === null ? '' : `STRETCH ${o.kind === 'TOP_N' ? `P${o.stretchTarget}` : o.stretchTarget}: +${o.stretchBonus} CR`,
          signed: signedIds.has(o.id),
          canSign: !signedIds.has(o.id) && !slotsFull
        }))
      },
      challenges: career.getChallengeStatus(now).map(({ challenge, progress, complete }) => ({
        id: challenge.id,
        period: challenge.period.toUpperCase(),
        description: challenge.description,
        progress,
        target: challenge.target,
        percent: Math.round((Math.min(progress, challenge.target) / challenge.target) * 100),
        complete,
        reward: challenge.reward,
        expiresAt: challenge.expiresAt,
        countdown: formatCountdown(challenge.expiresAt - now)
      })),
      licences: LICENCE_TESTS.map((t) => {
        const medal = career.licences[t.id] || null;
        return {
          id: t.id,
          name: t.name,
          brief: t.brief,
          timeLimitSec: t.timeLimitSec,
          medal,
          medalLabel: medal ? MEDAL_LABEL[medal] : 'NOT TAKEN'
        };
      }),
      unlocks: groups,
      comms: {
        lines: career.preRaceComms(),
        nemesis: nemesisId ? { rivalId: nemesisId, ...driverLabel(nemesisId), grudge: Math.round(career.grudges[nemesisId]) } : null,
        grudges: topGrudges
      }
    };
  }

  // --------------------------------------------------------------- actions

  /** @returns {ActionResult & { config?: CareerEventLaunch }} */
  race() {
    const career = this.deps.getCareer();
    const shipId = this.deps.getShipId();
    const entry = career.checkEntry(shipId);
    if (!entry.ok) {
      const message = `Cannot enter: ${entry.reasons.join('; ')}`;
      this._changed(message);
      return { ok: false, message };
    }
    const ev = career.currentEvent;
    /** @type {CareerEventLaunch} */
    const config = {
      kind: 'career-event',
      eventId: ev.id,
      circuitId: ev.circuitId,
      modeId: ev.modeId,
      laps: ev.laps,
      sectors: ev.sectors,
      aiSkillScale: ev.aiSkillScale,
      seed: `${career.seasonSeed}-${ev.id}`,
      rivalAggression: career.rivalAggression(),
      shipId
    };
    this.deps.onStartEvent(config);
    return { ok: true, message: `Starting ${ev.name}`, config };
  }

  /**
   * @param {string} testId
   * @returns {ActionResult & { config?: LicenceLaunch }}
   */
  takeTest(testId) {
    const test = LICENCE_TESTS.find((t) => t.id === testId);
    if (!test) return { ok: false, message: `Unknown licence test ${testId}` };
    const career = this.deps.getCareer();
    /** @type {LicenceLaunch} */
    const config = {
      kind: 'licence',
      testId: test.id,
      circuitId: test.circuitId,
      timeLimitSec: test.timeLimitSec,
      objective: test.objective,
      thresholds: test.thresholds,
      seed: `${career.seed}-LIC-${test.id}`,
      shipId: this.deps.getShipId()
    };
    this.deps.onStartEvent(config);
    return { ok: true, message: `Starting ${test.name}`, config };
  }

  /**
   * @param {string} contractId
   * @returns {ActionResult}
   */
  acceptContract(contractId) {
    const career = this.deps.getCareer();
    const res = career.acceptContract(contractId);
    if (res.ok) this.deps.persist(career);
    const message = res.ok ? 'Contract signed' : `Cannot sign: ${res.reason}`;
    this._changed(message);
    return { ok: res.ok, message };
  }

  /**
   * @param {string} contractId
   * @returns {ActionResult}
   */
  declineContract(contractId) {
    const career = this.deps.getCareer();
    const ok = career.declineContract(contractId);
    if (ok) this.deps.persist(career);
    const message = ok ? 'Contract released' : 'That contract was not signed';
    this._changed(message);
    return { ok, message };
  }

  /**
   * @param {string} nodeId
   * @returns {ActionResult}
   */
  unlock(nodeId) {
    const res = this.deps.purchaseUnlock(nodeId);
    const node = UNLOCK_NODES.find((n) => n.id === nodeId);
    const name = node ? node.name : nodeId;
    const message = res.ok
      ? `${name} unlocked${res.cost > 0 ? ` for ${formatCredits(res.cost)}` : ''}`
      : `${name} is locked: ${res.reasons.map((r) => r.message).join('; ')}`;
    this._changed(message);
    return { ok: res.ok, message };
  }
}

// -------------------------------------------------------------- summary view

/**
 * View model for the post-race summary.
 * @param {RaceSummary} summary
 */
export function buildSummaryView(summary) {
  const credits = [
    { label: 'Event payout', credits: summary.eventCredits },
    { label: 'Sponsor contracts', credits: summary.contractCredits },
    { label: 'Challenges', credits: summary.challengeCredits },
    { label: 'Championship trophy', credits: summary.trophyCredits }
  ].filter((c) => c.credits > 0);
  const grudges = Object.keys(summary.grudgeDeltas)
    .filter((id) => Math.abs(summary.grudgeDeltas[id]) >= 1)
    .sort((a, b) => Math.abs(summary.grudgeDeltas[b]) - Math.abs(summary.grudgeDeltas[a]))
    .slice(0, 5)
    .map((id) => ({ rivalId: id, ...driverLabel(id), delta: summary.grudgeDeltas[id] }));
  const unlocks = summary.newUnlocks.map((id) => {
    const n = UNLOCK_NODES.find((x) => x.id === id);
    return n ? n.name : id;
  });
  let seasonEnd = null;
  if (summary.seasonEnd) {
    const p = summary.seasonEnd.promotion;
    seasonEnd = {
      leagueId: summary.seasonEnd.leagueId,
      position: p.position,
      headline: p.careerComplete
        ? 'WORLD TITLE: CAREER COMPLETE'
        : p.promoted
          ? `PROMOTED: FINISHED P${p.position}`
          : `SEASON OVER: FINISHED P${p.position}, RETRY THE LEAGUE`,
      topThree: summary.seasonEnd.standings.slice(0, 3).map((r) => ({ rank: r.rank, ...driverLabel(r.driverId), points: r.points }))
    };
  }
  return {
    title: summary.dnf ? 'DID NOT FINISH' : `FINISHED P${summary.position}`,
    countedAsEvent: summary.countedAsEvent,
    pointsEarned: summary.pointsEarned,
    credits,
    creditsTotal: summary.creditsEarned,
    contracts: summary.contractResults.map((c) => ({ id: c.contractId, met: c.met, stretchMet: c.stretchMet, credits: c.credits })),
    challenges: summary.challengesCompleted.map((c) => ({ id: c.id, description: c.description, reward: c.reward })),
    grudges,
    comms: summary.comms,
    unlocks,
    seasonEnd
  };
}

// ---------------------------------------------------------------- navigation

/** @typedef {'next'|'prev'|'nextSection'|'prevSection'|'activate'|'back'|null} NavAction */

/**
 * Keyboard key -> navigation action. Enter/Space are left to native buttons.
 * @param {string} key
 * @returns {NavAction}
 */
export function keyToNavAction(key) {
  switch (key) {
    case 'ArrowDown':
    case 'ArrowRight':
      return 'next';
    case 'ArrowUp':
    case 'ArrowLeft':
      return 'prev';
    case 'PageDown':
      return 'nextSection';
    case 'PageUp':
      return 'prevSection';
    case 'Escape':
    case 'Backspace':
      return 'back';
    default:
      return null;
  }
}

/** Standard-mapping gamepad buttons. */
const PAD = { A: 0, B: 1, LB: 4, RB: 5, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const STICK_THRESHOLD = 0.55;
const REPEAT_DELAY = 0.38;
const REPEAT_RATE = 0.12;

/**
 * Edge-detected, auto-repeating menu navigation from a gamepad snapshot.
 * Allocation-free per call (GEMINI.md §1.2).
 */
export class GamepadNavigator {
  constructor() {
    /** @type {NavAction} */
    this._held = null;
    this._holdTime = 0;
    this._repeatTimer = 0;
    this._aDown = false;
    this._bDown = false;
  }

  /**
   * @param {{ buttons: ReadonlyArray<{ pressed: boolean }|undefined>, axes: ReadonlyArray<number> }|null|undefined} pad
   * @param {number} dt seconds since the last call
   * @returns {NavAction}
   */
  next(pad, dt) {
    if (!pad) {
      this._held = null;
      this._aDown = false;
      this._bDown = false;
      return null;
    }
    const b = pad.buttons;
    const pressed = (/** @type {number} */ i) => !!(b[i] && /** @type {{ pressed: boolean }} */ (b[i]).pressed);
    const ax = pad.axes[0] || 0;
    const ay = pad.axes[1] || 0;

    const a = pressed(PAD.A);
    const back = pressed(PAD.B);
    const aEdge = a && !this._aDown;
    const bEdge = back && !this._bDown;
    this._aDown = a;
    this._bDown = back;
    if (aEdge) return 'activate';
    if (bEdge) return 'back';

    /** @type {NavAction} */
    let dir = null;
    if (pressed(PAD.DOWN) || pressed(PAD.RIGHT) || ay > STICK_THRESHOLD || ax > STICK_THRESHOLD) dir = 'next';
    else if (pressed(PAD.UP) || pressed(PAD.LEFT) || ay < -STICK_THRESHOLD || ax < -STICK_THRESHOLD) dir = 'prev';
    else if (pressed(PAD.RB)) dir = 'nextSection';
    else if (pressed(PAD.LB)) dir = 'prevSection';

    if (dir === null) {
      this._held = null;
      return null;
    }
    if (dir !== this._held) {
      this._held = dir;
      this._holdTime = 0;
      this._repeatTimer = REPEAT_DELAY;
      return dir;
    }
    this._holdTime += dt;
    this._repeatTimer -= dt;
    if (this._repeatTimer <= 0 && dir !== 'nextSection' && dir !== 'prevSection') {
      this._repeatTimer = REPEAT_RATE;
      return dir;
    }
    return null;
  }
}
