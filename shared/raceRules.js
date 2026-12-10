// @ts-check
/**
 * CYBERDRIVE 2099 — Race rules shared by the client, the leaderboard verifier and
 * the multiplayer server.
 *
 * Pure and deterministic: no DOM, no Three.js, no wall clock, no randomness.
 * Progress is measured along the track spline (`s`, metres). Features repeat every
 * `lapLength` metres, so lap N spans [N*lapLength, (N+1)*lapLength).
 *
 * `RaceProgressTracker.update` is allocation-free and returns a bit mask of what
 * happened during the step, so callers can react (HUD, audio, events) without
 * the tracker knowing about any of them.
 */

export const RaceEvent = Object.freeze({
  NONE: 0,
  SECTOR: 1,
  LAP: 2,
  FINISH: 4,
  START: 8
});

export const DEFAULT_SECTORS_PER_LAP = 3;

/**
 * Sub-step crossing time: when progress jumps from `prevS` to `currS` during a
 * step of length `dt`, interpolate the moment the line `lineS` was crossed, so lap
 * times have sub-frame precision (a 60 Hz step is 16.7 ms; leaderboards need ms).
 * @param {number} prevS
 * @param {number} currS
 * @param {number} lineS
 * @param {number} timeAtPrev
 * @param {number} dt
 * @returns {number}
 */
export function interpolateCrossingTime(prevS, currS, lineS, timeAtPrev, dt) {
  const span = currS - prevS;
  if (span <= 0) return timeAtPrev + dt;
  const t = (lineS - prevS) / span;
  return timeAtPrev + dt * Math.max(0, Math.min(1, t));
}

/**
 * Round to whole milliseconds. Used for every time that is stored, compared
 * or sent over the network, so client and server agree exactly.
 * @param {number} seconds
 * @returns {number}
 */
export function toMillis(seconds) {
  return Math.round(seconds * 1000);
}

/**
 * Format milliseconds as m:ss.mmm.
 * @param {number} ms
 * @returns {string}
 */
export function formatRaceTime(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '--:--.---';
  const total = Math.round(ms);
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const milli = total % 1000;
  return `${m}:${String(s).padStart(2, '0')}.${String(milli).padStart(3, '0')}`;
}

/**
 * Format a signed split delta: "-0.342" (ahead) or "+1.205" (behind).
 * @param {number} ms
 * @returns {string}
 */
export function formatDelta(ms) {
  if (!Number.isFinite(ms)) return '';
  const sign = ms < 0 ? '-' : '+';
  return `${sign}${(Math.abs(ms) / 1000).toFixed(3)}`;
}

/**
 * @typedef {object} RaceRulesConfig
 * @property {number} lapLength        Metres per lap.
 * @property {number} totalLaps        0 = endless (no finish line).
 * @property {number} [sectorsPerLap]  Timing sectors per lap.
 * @property {number} [startS]         Progress at the start line (grid offset is allowed to be negative).
 */

export class RaceProgressTracker {
  /** @param {RaceRulesConfig} config */
  constructor(config) {
    this.lapLength = 1;
    this.totalLaps = 0;
    this.sectorsPerLap = DEFAULT_SECTORS_PER_LAP;
    this.sectorLength = 1;
    this.startS = 0;

    // Live state
    this.time = 0;                // seconds since the start
    this.started = false;
    this.finished = false;
    this.finishTime = 0;          // seconds (sub-step accurate)
    this.lapIndex = 0;            // 0-based lap currently being driven
    this.sectorIndex = 0;         // 0-based sector inside the current lap
    this.lastS = 0;
    this.lapStartTime = 0;
    this.sectorStartTime = 0;
    this.lastCompletedLapMs = 0;
    this.lastCompletedSectorMs = 0;
    this.lastCompletedSectorIndex = -1;

    /** Completed lap times in ms (pre-sized, filled in order). @type {number[]} */
    this.lapTimesMs = [];
    /** Completed sector times in ms, flat: lap * sectorsPerLap + sector. @type {number[]} */
    this.sectorTimesMs = [];
    this.bestLapMs = Infinity;
    this.reset(config);
  }

  /** @param {RaceRulesConfig} config */
  reset(config) {
    if (!(config.lapLength > 0)) throw new RangeError('lapLength must be > 0');
    if (!(config.totalLaps >= 0) || !Number.isInteger(config.totalLaps)) {
      throw new RangeError('totalLaps must be a non-negative integer');
    }
    this.lapLength = config.lapLength;
    this.totalLaps = config.totalLaps;
    this.sectorsPerLap = Math.max(1, Math.floor(config.sectorsPerLap ?? DEFAULT_SECTORS_PER_LAP));
    this.sectorLength = this.lapLength / this.sectorsPerLap;
    this.startS = config.startS ?? 0;

    this.time = 0;
    this.started = false;
    this.finished = false;
    this.finishTime = 0;
    this.lapIndex = 0;
    this.sectorIndex = 0;
    this.lastS = this.startS;
    this.lapStartTime = 0;
    this.sectorStartTime = 0;
    this.lastCompletedLapMs = 0;
    this.lastCompletedSectorMs = 0;
    this.lastCompletedSectorIndex = -1;
    this.lapTimesMs.length = 0;
    this.sectorTimesMs.length = 0;
    this.bestLapMs = Infinity;
  }

  /** Total distance of the race in metres (Infinity when endless). */
  get raceDistance() {
    return this.totalLaps > 0 ? this.totalLaps * this.lapLength : Infinity;
  }

  /** 0..1 progress through the whole race (0 for endless races). */
  get raceProgress() {
    if (this.totalLaps <= 0) return 0;
    return Math.max(0, Math.min(1, (this.lastS - this.startS) / this.raceDistance));
  }

  /** 1-based lap number for display, clamped to totalLaps once finished. */
  get displayLap() {
    const lap = this.lapIndex + 1;
    return this.totalLaps > 0 ? Math.min(lap, this.totalLaps) : lap;
  }

  /**
   * Advance one fixed step. Allocation-free.
   * @param {number} dt     Step length in seconds.
   * @param {number} s      Current progress along the spline (metres, monotonic in a race).
   * @returns {number}      RaceEvent bit mask.
   */
  update(dt, s) {
    if (this.finished) return RaceEvent.NONE;

    let events = RaceEvent.NONE;
    const prevS = this.lastS;
    const timeAtPrev = this.time;

    if (!this.started) {
      this.started = true;
      events |= RaceEvent.START;
    }
    this.time += dt;

    // Progress relative to the start line; going backwards never un-completes anything.
    const rel = s - this.startS;
    const prevRel = prevS - this.startS;
    if (rel <= prevRel) {
      this.lastS = Math.max(this.lastS, s);
      return events;
    }

    // Walk every sector boundary crossed this step (a fast car can cross more than one).
    let nextBoundary = (this.lapIndex * this.sectorsPerLap + this.sectorIndex + 1) * this.sectorLength;
    while (rel >= nextBoundary && !this.finished) {
      const crossT = interpolateCrossingTime(prevRel, rel, nextBoundary, timeAtPrev, dt);

      // Differences of rounded cumulative times, so sectors sum exactly to laps
      // and laps sum exactly to the finish time.
      const sectorMs = toMillis(crossT) - toMillis(this.sectorStartTime);
      this.sectorTimesMs.push(sectorMs);
      this.lastCompletedSectorMs = sectorMs;
      this.lastCompletedSectorIndex = this.sectorIndex;
      this.sectorStartTime = crossT;
      events |= RaceEvent.SECTOR;

      this.sectorIndex++;
      if (this.sectorIndex >= this.sectorsPerLap) {
        // Lap boundary
        const lapMs = toMillis(crossT) - toMillis(this.lapStartTime);
        this.lapTimesMs.push(lapMs);
        this.lastCompletedLapMs = lapMs;
        if (lapMs < this.bestLapMs) this.bestLapMs = lapMs;
        this.lapStartTime = crossT;
        this.sectorIndex = 0;
        this.lapIndex++;
        events |= RaceEvent.LAP;

        if (this.totalLaps > 0 && this.lapIndex >= this.totalLaps) {
          this.finished = true;
          this.finishTime = crossT;
          events |= RaceEvent.FINISH;
        }
      }
      nextBoundary = (this.lapIndex * this.sectorsPerLap + this.sectorIndex + 1) * this.sectorLength;
    }

    this.lastS = s;
    return events;
  }

  /** Finish time in whole ms (0 if not finished). */
  get finishMs() {
    return this.finished ? toMillis(this.finishTime) : 0;
  }

  /**
   * Plain snapshot for results screens, saves and network messages.
   * Allocates; call on events, not every frame.
   */
  snapshot() {
    return {
      totalLaps: this.totalLaps,
      lapLength: this.lapLength,
      sectorsPerLap: this.sectorsPerLap,
      finished: this.finished,
      finishMs: this.finishMs,
      lapTimesMs: this.lapTimesMs.slice(),
      sectorTimesMs: this.sectorTimesMs.slice(),
      bestLapMs: Number.isFinite(this.bestLapMs) ? this.bestLapMs : 0
    };
  }
}

/**
 * Compare a live sector against a reference (personal best / ghost) sector list.
 * @param {number[]} referenceSectorMs   flat sector list of the reference run
 * @param {number} flatSectorIndex       lap * sectorsPerLap + sector
 * @param {number} cumulativeMs          live cumulative time at the end of that sector
 * @returns {number|null}                delta in ms (negative = ahead), or null without reference
 */
export function cumulativeSectorDelta(referenceSectorMs, flatSectorIndex, cumulativeMs) {
  if (!referenceSectorMs || flatSectorIndex < 0 || flatSectorIndex >= referenceSectorMs.length) return null;
  let ref = 0;
  for (let i = 0; i <= flatSectorIndex; i++) ref += referenceSectorMs[i];
  return cumulativeMs - ref;
}

/**
 * Order competitors by race standing: finished first (by finish time), then by
 * distance covered. Pure; returns a new array of indices into `entries`.
 * @param {Array<{finished: boolean, finishMs: number, progressS: number}>} entries
 * @returns {number[]}
 */
export function rankCompetitors(entries) {
  const idx = entries.map((_, i) => i);
  idx.sort((a, b) => {
    const ea = entries[a];
    const eb = entries[b];
    if (ea.finished !== eb.finished) return ea.finished ? -1 : 1;
    if (ea.finished) return ea.finishMs - eb.finishMs || a - b;
    return eb.progressS - ea.progressS || a - b;
  });
  return idx;
}
