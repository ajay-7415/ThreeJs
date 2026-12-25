// @ts-check
/**
 * CYBERDRIVE 2099 — Race session: turns a run into an actual race.
 *
 * Owns everything between the start lights and the results screen:
 *  - mode / circuit / lap configuration chosen in the Quick Race menu or by a career event
 *  - 3-2-1 countdown that holds the physics
 *  - per-fixed-step lap and sector timing (shared/raceRules.js, sub-step accurate, whole ms)
 *  - the input tape of the run (quantised inputs are what the physics actually receives,
 *    so a Time Trial can be re-simulated bit for bit by shared/simCore.js)
 *  - live sector deltas against the personal best lap
 *  - race statistics for the career (near misses, clean laps, rams, overtakes, boss damage)
 *  - the finish: grid classification, lap records, and a result snapshot
 *
 * Collaborators (grid, mode director, race director, save) are attached by main.js so the
 * session stays testable in Node without Three.js scenes.
 */

import { CONFIG, GameModeId } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { GAME_MODE_SPECS } from '../modes/gameModes.js';
import { CIRCUIT_REGISTRY, getCircuitByIndex } from '../track/circuitRegistry.js';
import { RaceProgressTracker, RaceEvent, toMillis } from '../../shared/raceRules.js';
import { InputTape, packFlags } from '../../shared/inputTape.js';
import { SIM_VERSION } from '../../shared/simCore.js';
import { PersonalBestStore } from './personalBests.js';

export const PLAYER_ID = 'player';
export const COUNTDOWN_SECONDS = 3;
export const FINISH_HOLD_SECONDS = 2.5;
export const MAX_RACE_LAPS = 10;
/** Contact with the same rival within this window counts as one ram. */
const RAM_DEBOUNCE_SECONDS = 0.75;

export const RacePhase = Object.freeze({
  IDLE: 'IDLE',
  COUNTDOWN: 'COUNTDOWN',
  RACING: 'RACING',
  FINISHING: 'FINISHING',
  DONE: 'DONE'
});

/**
 * @typedef {object} RaceConfig
 * @property {string} modeId
 * @property {number} circuitIndex
 * @property {number} laps          0 for endless modes
 * @property {string} eventId       career event id, '' for a free race
 * @property {string|null} seed
 * @property {boolean} countdown
 * @property {boolean|null} traffic  overrides the mode's hasTraffic when set
 * @property {{ id: string, def: import('../editor/trackSchema.js').TrackDef }|null} customTrack
 *           an editor track (race/customTrack.js prepareCustomTrack) instead of a shipped circuit
 */

/**
 * Fill defaults and clamp a race configuration from menus, career or URLs.
 * @param {any} [raw]
 * @returns {RaceConfig}
 */
export function normalizeRaceConfig(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const modeId = typeof r.modeId === 'string' && GAME_MODE_SPECS[r.modeId] ? r.modeId : GameModeId.GRAND_PRIX;
  const spec = GAME_MODE_SPECS[modeId];
  const circuitIndex = Number.isInteger(r.circuitIndex) && r.circuitIndex >= 0 && r.circuitIndex < CIRCUIT_REGISTRY.length
    ? r.circuitIndex
    : 0;
  let laps = 0;
  if (spec.hasLaps) {
    laps = Number.isInteger(r.laps) ? Math.max(1, Math.min(MAX_RACE_LAPS, r.laps)) : spec.totalLaps;
  }
  return {
    modeId,
    circuitIndex,
    laps,
    eventId: typeof r.eventId === 'string' && r.eventId.length <= 64 ? r.eventId : '',
    seed: typeof r.seed === 'string' && r.seed.length > 0 && r.seed.length <= 32 ? r.seed : null,
    countdown: r.countdown !== false,
    traffic: typeof r.traffic === 'boolean' ? r.traffic : null,
    customTrack: spec.hasLaps && r.customTrack && typeof r.customTrack.id === 'string'
      && r.customTrack.def && Array.isArray(r.customTrack.def.controlPoints)
      ? { id: r.customTrack.id, def: r.customTrack.def }
      : null
  };
}

/**
 * @typedef {object} RaceSessionDeps
 * @property {typeof eventBus} [bus]
 * @property {PersonalBestStore} [pbStore]
 */

/**
 * @typedef {object} RaceCollaborators
 * @property {{ competitors: Array<any>, finishRace(): any[] }} [grid]
 * @property {{ startSession(modeId: string): void, onLapComplete(): boolean }} [modes]
 * @property {{ startRaceSession(sectorIndex: number): void }} [director]
 * @property {{ recordCircuitLapTime(circuitId: string, seconds: number): boolean }} [save]
 */

export class RaceSession {
  /** @param {RaceSessionDeps} [deps] */
  constructor(deps = {}) {
    this.bus = deps.bus || eventBus;
    this.pbStore = deps.pbStore || new PersonalBestStore();

    /** @type {RaceCollaborators} */
    this.collab = {};
    this.config = normalizeRaceConfig({});
    /** @type {string} one of RacePhase */
    this.phase = RacePhase.IDLE;
    this.circuitId = getCircuitByIndex(0).id;
    this.circuitName = getCircuitByIndex(0).name;

    this.lapLength = CONFIG.PROGRESSION.LAP_LENGTH_METERS;
    this.tracker = new RaceProgressTracker({ lapLength: this.lapLength, totalLaps: 0 });
    this.tape = new InputTape();
    /** Inputs handed to the physics while recording (quantised steer). */
    this.applied = { steer: 0, boost: false, brake: false, pitchUp: false, pitchDown: false, jump: false, dodge: false };

    this.countdownLeft = 0;
    this._lastCountdownShown = -1;
    this.finishHold = 0;

    /** @type {import('../../shared/simCore.js').RunSetup|null} */
    this.setup = null;
    /** @type {import('./personalBests.js').PersonalBest|null} */
    this.pb = null;
    this.newPersonalBest = false;
    /** @type {ReturnType<RaceSession['snapshot']>|null} */
    this.result = null;
    /** @type {((result: ReturnType<RaceSession['snapshot']>) => void)|null} */
    this.onComplete = null;

    this.stats = this._freshStats();
    /** @type {Map<string, boolean>} rival id -> was ahead of the player at the last standings update */
    this._aheadOfPlayer = new Map();
    /** @type {Map<string, number>} rival id -> race time of the last counted ram */
    this._lastRamAt = new Map();
    /** @type {Map<string, { idx: number, start: number, metres: number }>} rival id -> lap being driven, its start time and length */
    this._rivalLaps = new Map();
    this._rivalFastestSec = Infinity;
    /** @type {string|null} */
    this._rivalFastestId = null;
    /** @type {{ position: number, finishOrder: string[]|null, classification: any[]|null, fastestLapId: string|null }} */
    this._finish = { position: 0, finishOrder: null, classification: null, fastestLapId: null };
    /** @type {Array<() => void>} */
    this._subs = [];
  }

  _freshStats() {
    return {
      nearMisses: 0,
      cleanLaps: 0,
      hitsThisLap: 0,
      bossDamage: 0,
      bossesDefeated: 0,
      /** @type {Record<string, number>} */
      rams: {},
      /** @type {Record<string, number>} */
      overtakes: {}
    };
  }

  /** @param {RaceCollaborators} collaborators */
  attach(collaborators) {
    this.collab = { ...this.collab, ...collaborators };
    return this;
  }

  /**
   * Choose what the next race will be. Takes effect at begin().
   * @param {any} raw
   */
  configure(raw) {
    this.config = normalizeRaceConfig(raw);
    return this.config;
  }

  get spec() {
    return GAME_MODE_SPECS[this.config.modeId];
  }

  get isLapRace() {
    return this.config.laps > 0;
  }

  /** Bosses that end the run when all are beaten; 0 in modes without a fixed list. */
  get bossesToBeat() {
    return this.spec.bossOrder?.length ?? 0;
  }

  get allBossesBeaten() {
    return this.bossesToBeat > 0 && this.stats.bossesDefeated >= this.bossesToBeat;
  }

  /** True while the start lights are counting down: the caller must not step physics. */
  get holdsPhysics() {
    return this.phase === RacePhase.COUNTDOWN;
  }

  get isActive() {
    return this.phase === RacePhase.COUNTDOWN || this.phase === RacePhase.RACING || this.phase === RacePhase.FINISHING;
  }

  /** Whole countdown number to show (3, 2, 1) or 0 once green. */
  get countdownValue() {
    return this.phase === RacePhase.COUNTDOWN ? Math.max(1, Math.ceil(this.countdownLeft)) : 0;
  }

  get elapsedMs() {
    return toMillis(this.tracker.finished ? this.tracker.finishTime : this.tracker.time);
  }

  get currentLapMs() {
    return toMillis(this.tracker.time - this.tracker.lapStartTime);
  }

  get displayLap() {
    return this.tracker.displayLap;
  }

  get bestLapMs() {
    return Number.isFinite(this.tracker.bestLapMs) ? this.tracker.bestLapMs : 0;
  }

  /**
   * Start a race with the current configuration. Silently replaces any running session
   * (a restart is not a DNF).
   * @param {{ startS?: number, lapLength?: number, shipIndex?: number, wingId?: string, shieldsLevel?: number, overdriveLevel?: number }} [opts]
   *   lapLength: metres per lap of the loaded track (custom loops differ from the shipped 2400 m)
   */
  begin(opts = {}) {
    this._unsubscribe();
    const cfg = this.config;
    const startS = Number.isFinite(opts.startS) ? /** @type {number} */ (opts.startS) : 0;
    this.lapLength = Number.isFinite(opts.lapLength) && /** @type {number} */ (opts.lapLength) > 50
      ? /** @type {number} */ (opts.lapLength)
      : CONFIG.PROGRESSION.LAP_LENGTH_METERS;

    this.tracker.reset({ lapLength: this.lapLength, totalLaps: cfg.laps, startS });
    this.tape.clear();
    this.stats = this._freshStats();
    this._aheadOfPlayer.clear();
    this._lastRamAt.clear();
    this._rivalLaps.clear();
    this._rivalFastestSec = Infinity;
    this._rivalFastestId = null;
    this._finish = { position: 0, finishOrder: null, classification: null, fastestLapId: null };
    this.result = null;
    this.newPersonalBest = false;

    if (cfg.customTrack) {
      this.circuitId = cfg.customTrack.id;
      this.circuitName = cfg.customTrack.def.name;
    } else {
      const circuit = getCircuitByIndex(cfg.circuitIndex);
      this.circuitId = circuit.id;
      this.circuitName = circuit.name;
    }
    this.pb = this.pbStore.get(cfg.modeId, this.circuitId);
    this.setup = {
      simVersion: SIM_VERSION,
      circuitIndex: cfg.circuitIndex,
      laps: Math.max(1, cfg.laps),
      shipIndex: opts.shipIndex ?? 0,
      wingId: opts.wingId ?? 'stock_gt',
      shieldsLevel: opts.shieldsLevel ?? 1,
      overdriveLevel: opts.overdriveLevel ?? 1
    };

    this.collab.modes?.startSession(cfg.modeId);
    this.collab.director?.startRaceSession(cfg.circuitIndex);
    this._subscribe();

    this.countdownLeft = COUNTDOWN_SECONDS;
    this._lastCountdownShown = -1;
    this.finishHold = 0;
    this.phase = cfg.countdown ? RacePhase.COUNTDOWN : RacePhase.RACING;

    this.bus.emit(Events.RACE_SESSION_START, {
      modeId: cfg.modeId,
      circuitIndex: cfg.circuitIndex,
      circuitId: this.circuitId,
      laps: cfg.laps,
      eventId: cfg.eventId,
      personalBestMs: this.pb ? this.pb.lapMs : 0
    });
    if (this.phase === RacePhase.RACING) this.bus.emit(Events.RACE_COUNTDOWN, 0);
  }

  /**
   * Advance the start lights by real (render) time.
   * @param {number} dt
   */
  tickCountdown(dt) {
    if (this.phase !== RacePhase.COUNTDOWN) return;
    this.countdownLeft -= dt;
    if (this.countdownLeft <= 0) {
      this.phase = RacePhase.RACING;
      this._lastCountdownShown = 0;
      this.bus.emit(Events.RACE_COUNTDOWN, 0);
      return;
    }
    const n = Math.ceil(this.countdownLeft);
    if (n !== this._lastCountdownShown) {
      this._lastCountdownShown = n;
      this.bus.emit(Events.RACE_COUNTDOWN, n);
    }
  }

  /**
   * Called once per fixed step before the player update. While racing, records the
   * step on the tape and returns the quantised inputs the physics must use, so the
   * live run and any replay of its tape are the same simulation.
   * @template {{ steer: number, boost: boolean, brake: boolean, pitchUp?: boolean, pitchDown?: boolean, jump?: boolean, dodge?: boolean }} T
   * @param {T} actions
   * @returns {T | RaceSession['applied']}
   */
  captureInput(actions) {
    if (this.phase !== RacePhase.RACING) return actions;
    const a = this.applied;
    a.boost = !!actions.boost;
    a.brake = !!actions.brake;
    a.pitchUp = !!actions.pitchUp;
    a.pitchDown = !!actions.pitchDown;
    a.jump = !!actions.jump;
    a.dodge = !!actions.dodge;
    a.steer = this.tape.push(Number.isFinite(actions.steer) ? actions.steer : 0, packFlags(a));
    return a;
  }

  /**
   * Called once per fixed step after the player update.
   * @param {number} dt
   * @param {number} s   player progress along the spline
   * @returns {number}   RaceEvent mask of this step
   */
  afterStep(dt, s) {
    if (this.phase === RacePhase.FINISHING) {
      this.finishHold -= dt;
      if (this.finishHold <= 0) this._complete(false, true);
      return RaceEvent.NONE;
    }
    if (this.phase !== RacePhase.RACING) return RaceEvent.NONE;

    const ev = this.tracker.update(dt, s);
    if (this.isLapRace && this.spec.hasRivals) this._trackRivalLaps();
    if (ev & RaceEvent.SECTOR) this._onSector();
    if (ev & RaceEvent.LAP) this._onLap();
    if (ev & RaceEvent.FINISH) this._onFinish();
    return ev;
  }

  /**
   * End the session early (crash-out, quit to menu). Emits a DNF result for lap races and for a
   * gauntlet with bosses left. An endless run always ends this way, so with rivals its
   * result is the place held at that moment, unless the player quits.
   * @param {{ quit?: boolean }} [how]  quit: the player left the race, instead of crashing
   * @returns {ReturnType<RaceSession['snapshot']>|null}
   */
  abandon({ quit = false } = {}) {
    if (!this.isActive) return null;
    if (this.phase === RacePhase.FINISHING) return this._complete(false, false);
    const grid = this.collab.grid;
    if (!quit && !this.isLapRace && this.spec.hasRivals && grid && grid.competitors.length > 0) {
      // The grid may not have sorted its cars since they last moved.
      this._setFinishOrder([...grid.competitors].sort((a, b) => b.s - a.s));
    }
    return this._complete(quit || this.isLapRace || this.bossesToBeat > 0, false);
  }

  /** Forget the session without reporting anything (e.g. leaving to the editor). */
  reset() {
    this._unsubscribe();
    this.phase = RacePhase.IDLE;
  }

  // --- step events --------------------------------------------------------

  _onSector() {
    const t = this.tracker;
    const sectorInLap = t.lastCompletedSectorIndex;
    const flatIdx = t.sectorTimesMs.length - 1;
    let deltaMs = NaN;
    const pb = this.pb;
    if (pb && pb.sectorsMs.length === t.sectorsPerLap) {
      let live = 0;
      let ref = 0;
      for (let k = 0; k <= sectorInLap; k++) {
        live += t.sectorTimesMs[flatIdx - sectorInLap + k];
        ref += pb.sectorsMs[k];
      }
      deltaMs = live - ref;
    }
    this.bus.emit(Events.SECTOR_SPLIT_TIME, sectorInLap + 1, t.lastCompletedSectorMs / 1000, deltaMs / 1000);
  }

  _onLap() {
    const t = this.tracker;
    const lapMs = t.lastCompletedLapMs;
    const lapNumber = t.lapTimesMs.length;
    const sectorsMs = t.sectorTimesMs.slice(-t.sectorsPerLap);

    // The reference for the next laps at once, but only a finished race saves it.
    const isPb = !this.pb || lapMs < this.pb.lapMs;
    if (isPb) this.pb = { lapMs, sectorsMs, shipIndex: this.setup ? this.setup.shipIndex : 0, at: 0 };
    if (this.stats.hitsThisLap === 0) this.stats.cleanLaps++;
    this.stats.hitsThisLap = 0;

    this.collab.modes?.onLapComplete();
    this.bus.emit(Events.LAP_COMPLETED, lapNumber, lapMs, isPb);
    if (this.config.laps > 1 && !t.finished && t.lapIndex === this.config.laps - 1) {
      this.bus.emit(Events.FINAL_LAP_TRIGGER, this.config.laps);
    }
  }

  /** @param {Array<any>} competitors  first place first */
  _setFinishOrder(competitors) {
    const order = competitors.map((c) => (c.isPlayer ? PLAYER_ID : String(c.id)));
    this._finish.finishOrder = order;
    this._finish.position = order.indexOf(PLAYER_ID) + 1;
  }

  _onFinish() {
    this.phase = RacePhase.FINISHING;
    this.finishHold = FINISH_HOLD_SECONDS;

    const grid = this.collab.grid;
    if (grid && this.spec.hasRivals && Array.isArray(grid.competitors) && grid.competitors.length > 0) {
      this._setFinishOrder(grid.competitors);
      this._finish.classification = grid.finishRace();
      const playerBestSec = this.bestLapMs > 0 ? this.bestLapMs / 1000 : Infinity;
      if (playerBestSec <= this._rivalFastestSec && Number.isFinite(playerBestSec)) this._finish.fastestLapId = PLAYER_ID;
      else this._finish.fastestLapId = this._rivalFastestId;
    } else {
      this._finish.position = 1;
    }

    if (this.pb) this.newPersonalBest = this.pbStore.submit(this.config.modeId, this.circuitId, this.pb);
    const best = this.bestLapMs;
    if (best > 0) this.collab.save?.recordCircuitLapTime(this.circuitId, best / 1000);
  }

  /** The last gauntlet boss is beaten. The laps on the way are no lap records. */
  _onBossesBeaten() {
    this.phase = RacePhase.FINISHING;
    this.finishHold = FINISH_HOLD_SECONDS;
    this._finish.position = 1;
  }

  /**
   * @param {boolean} dnf
   * @param {boolean} notify  call onComplete (the natural finish), not on abandon
   */
  _complete(dnf, notify) {
    this._unsubscribe();
    this.phase = RacePhase.DONE;
    const snap = this.snapshot(dnf);
    this.result = snap;
    this.bus.emit(Events.RACE_RESULT, snap);
    if (notify && this.onComplete) this.onComplete(snap);
    return snap;
  }

  /**
   * Result in the shape career/careerState.js `buildRaceResultFromSession` consumes,
   * plus timing detail for the results screen and the run setup for verification.
   * @param {boolean} [dnf]
   */
  snapshot(dnf = false) {
    const t = this.tracker;
    const cfg = this.config;
    const shipIndex = this.setup ? this.setup.shipIndex : 0;
    const ship = CONFIG.SHIPS[shipIndex];
    const finished = (t.finished || this.allBossesBeaten) && !dnf;
    return {
      eventId: cfg.eventId,
      modeId: cfg.modeId,
      circuitId: this.circuitId,
      circuitName: this.circuitName,
      circuitIndex: cfg.circuitIndex,
      customTrack: cfg.customTrack !== null,
      lapLength: this.lapLength,
      totalLaps: cfg.laps,
      position: dnf ? 0 : this._finish.position || 1,
      dnf,
      finished,
      ...(this._finish.finishOrder ? { finishOrder: this._finish.finishOrder.slice() } : {}),
      fastestLapId: this._finish.fastestLapId,
      classification: this._finish.classification,
      finishMs: finished ? this.elapsedMs : 0,
      elapsedMs: this.elapsedMs,
      lapTimesMs: t.lapTimesMs.slice(),
      sectorTimesMs: t.sectorTimesMs.slice(),
      sectorsPerLap: t.sectorsPerLap,
      bestLapMs: this.bestLapMs,
      personalBestMs: this.pbStore.get(cfg.modeId, this.circuitId)?.lapMs ?? 0,
      newPersonalBest: this.newPersonalBest,
      nearMisses: this.stats.nearMisses,
      cleanLaps: this.stats.cleanLaps,
      bossDamage: this.stats.bossDamage,
      bossesDefeated: this.stats.bossesDefeated,
      rams: { ...this.stats.rams },
      overtakes: { ...this.stats.overtakes },
      shipId: ship ? ship.id : -1,
      verifiable: this.isVerifiable(finished)
    };
  }

  /** @param {boolean} finished */
  isVerifiable(finished = this.tracker.finished) {
    // Custom tracks are not re-simulated by the server yet (shared/simCore.js runs shipped circuits).
    return finished && this.config.modeId === GameModeId.TIME_TRIAL && !this.config.customTrack
      && !this.tape.overflowed && this.setup !== null;
  }

  /**
   * Package a finished Time Trial for leaderboard submission / ghost sharing.
   * @returns {{ setup: import('../../shared/simCore.js').RunSetup, tape: string, finishMs: number }|null}
   */
  exportRun() {
    if (!this.result || !this.result.verifiable || !this.setup) return null;
    return { setup: { ...this.setup }, tape: this.tape.toBase64Url(), finishMs: this.result.finishMs };
  }

  /**
   * Time every rival's laps (start/finish line at s = 0, 1 lap = lapLength) to find
   * the race's fastest lap. Rivals start ahead of the line: their first lap is shorter, so its
   * time is scaled up to a whole lap. Step resolution (1/60 s) is plenty for a ranking.
   */
  _trackRivalLaps() {
    const comps = this.collab.grid?.competitors;
    if (!comps) return;
    const now = this.tracker.time;
    for (let i = 0; i < comps.length; i++) {
      const c = comps[i];
      if (c.isPlayer || !Number.isFinite(c.s)) continue;
      const id = String(c.id);
      const idx = Math.floor(c.s / this.lapLength);
      let lap = this._rivalLaps.get(id);
      if (!lap) {
        lap = { idx, start: now, metres: (idx + 1) * this.lapLength - c.s };
        this._rivalLaps.set(id, lap);
        continue;
      }
      if (idx > lap.idx) {
        if (lap.idx >= 0) {
          const lapSec = (now - lap.start) * (this.lapLength / lap.metres);
          if (lapSec > 0 && lapSec < this._rivalFastestSec) {
            this._rivalFastestSec = lapSec;
            this._rivalFastestId = id;
          }
        }
        lap.idx = idx;
        lap.start = now;
        lap.metres = this.lapLength;
      }
    }
  }

  // --- statistics -----------------------------------------------------------

  _subscribe() {
    const bus = this.bus;
    const st = () => this.stats;
    this._subs.push(
      bus.on(Events.GRAZE_TRIGGER, () => {
        if (this.phase === RacePhase.RACING) st().nearMisses++;
      }),
      bus.on(Events.SHIELD_HIT, () => {
        if (this.phase === RacePhase.RACING) st().hitsThisLap++;
      }),
      bus.on(Events.COLLISION, (kind, rivalId) => {
        if (this.phase !== RacePhase.RACING) return;
        st().hitsThisLap++;
        if (kind !== 'RIVAL_BUMPER' || typeof rivalId !== 'string') return;
        const now = this.tracker.time;
        const last = this._lastRamAt.get(rivalId);
        if (last !== undefined && now - last < RAM_DEBOUNCE_SECONDS) {
          this._lastRamAt.set(rivalId, now);
          return;
        }
        this._lastRamAt.set(rivalId, now);
        st().rams[rivalId] = (st().rams[rivalId] || 0) + 1;
      }),
      bus.on(Events.BOSS_DAMAGED, (dealt) => {
        if (this.isActive && Number.isFinite(dealt) && dealt > 0) st().bossDamage += dealt;
      }),
      bus.on(Events.BOSS_DEFEATED, () => {
        if (this.isActive) st().bossesDefeated++;
        if (this.phase === RacePhase.RACING && this.allBossesBeaten) this._onBossesBeaten();
      }),
      bus.on(Events.GRAND_PRIX_STANDINGS, (competitors) => this._onStandings(competitors))
    );
  }

  _unsubscribe() {
    for (const off of this._subs) {
      try {
        off();
      } catch {
        // an already-removed listener is fine
      }
    }
    this._subs.length = 0;
  }

  /**
   * Count a pass on a rival when they go from ahead of the player to behind.
   * @param {Array<any>} competitors  sorted P1 first
   */
  _onStandings(competitors) {
    if (this.phase !== RacePhase.RACING || !Array.isArray(competitors)) return;
    let playerIdx = -1;
    for (let i = 0; i < competitors.length; i++) {
      if (competitors[i].isPlayer) {
        playerIdx = i;
        break;
      }
    }
    if (playerIdx < 0) return;
    for (let i = 0; i < competitors.length; i++) {
      const c = competitors[i];
      if (c.isPlayer) continue;
      const id = String(c.id);
      const ahead = i < playerIdx;
      if (this._aheadOfPlayer.get(id) === true && !ahead) {
        this.stats.overtakes[id] = (this.stats.overtakes[id] || 0) + 1;
      }
      this._aheadOfPlayer.set(id, ahead);
    }
  }
}

export const raceSession = new RaceSession();
