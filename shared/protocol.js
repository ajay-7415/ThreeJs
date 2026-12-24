// @ts-check
/**
 * CYBERDRIVE 2099 — Leaderboard wire protocol (client <-> local server).
 *
 * Versioned JSON message shapes and validators for submitting a Time Trial
 * run, querying a leaderboard and fetching a ghost. Every string and array
 * is bounded; validators return a normalised copy or an error, never throw.
 * This module has no heavy imports so the client can bundle it cheaply; the
 * server re-checks the run setup with shared/simCore.js before simulating.
 *
 * Routes (see server/README.md):
 *   POST /api/v1/runs                 SubmitRunRequest  -> SubmitRunResponse
 *   GET  /api/v1/leaderboard?...      LeaderboardQuery  -> LeaderboardResponse
 *   GET  /api/v1/ghosts/:entryId      GhostFetch        -> GhostResponse
 *   GET  /api/v1/health
 */

export const PROTOCOL_VERSION = 1;

export const MessageType = Object.freeze({
  SUBMIT_RUN: 'submit-run',
  LEADERBOARD_QUERY: 'leaderboard-query',
  GHOST_FETCH: 'ghost-fetch'
});

export const LIMITS = Object.freeze({
  /** Request body cap for POST /runs (a long 10-lap tape is well under this). */
  BODY_MAX_BYTES: 256 * 1024,
  /** base64url tape text (RLE-encoded inputs). */
  TAPE_MAX_CHARS: 200_000,
  NAME_MIN: 3,
  NAME_MAX: 16,
  DEVICE_ID_MIN: 16,
  DEVICE_ID_MAX: 64,
  ID_MAX: 40,
  CHECKPOINTS_MAX: 1200,
  LEADERBOARD_DEFAULT: 10,
  LEADERBOARD_MAX: 50,
  LAPS_MAX: 10,
  FINISH_MS_MAX: 20 * 60 * 1000
});

export const Period = Object.freeze({ ALL_TIME: 'all', WEEK: 'week' });

/** Leaderboards only accept re-simulatable runs, i.e. Time Trial. */
export const RANKED_MODES = Object.freeze(['TIME_TRIAL']);

const DEVICE_ID_RE = /^[A-Za-z0-9_-]+$/;
const SLUG_RE = /^[a-z0-9_-]+$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const WEEK_RE = /^(\d{4})-W(\d{2})$/;

/**
 * @template T
 * @typedef {{ ok: true, value: T } | { ok: false, error: string }} Checked
 */

/** @param {string} error @returns {{ ok: false, error: string }} */
const fail = (error) => ({ ok: false, error });

/**
 * A received version for an error message. Not every JSON value can be turned into text: String({ toString: 1 }) throws.
 * @param {unknown} v
 */
export function describeVersion(v) {
  return typeof v === 'number' || typeof v === 'string' ? String(v).slice(0, 8) : typeof v;
}

/** @param {unknown} v @returns {v is Record<string, any>} */
function isObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** @param {unknown} v @param {number} lo @param {number} hi */
function isInt(v, lo, hi) {
  return Number.isInteger(v) && /** @type {number} */ (v) >= lo && /** @type {number} */ (v) <= hi;
}

/**
 * @param {unknown} v
 * @returns {Checked<string>}
 */
export function checkDeviceId(v) {
  if (typeof v !== 'string') return fail('deviceId must be a string');
  if (v.length < LIMITS.DEVICE_ID_MIN || v.length > LIMITS.DEVICE_ID_MAX) return fail('deviceId has the wrong length');
  if (!DEVICE_ID_RE.test(v)) return fail('deviceId has invalid characters');
  return { ok: true, value: v };
}

/**
 * @typedef {{ simVersion: number, circuitIndex: number, laps: number, shipIndex: number, wingId: string, shieldsLevel: number, overdriveLevel: number }} RunSetupShape
 */

/**
 * Structural check of a run setup (the server re-validates it against the
 * game content with simCore.sanitizeRunSetup).
 * @param {unknown} v
 * @returns {Checked<RunSetupShape>}
 */
export function checkRunSetup(v) {
  if (!isObject(v)) return fail('setup must be an object');
  if (!isInt(v.simVersion, 1, 1000)) return fail('bad setup.simVersion');
  if (!isInt(v.circuitIndex, 0, 255)) return fail('bad setup.circuitIndex');
  if (!isInt(v.laps, 1, LIMITS.LAPS_MAX)) return fail('bad setup.laps');
  if (!isInt(v.shipIndex, 0, 255)) return fail('bad setup.shipIndex');
  if (typeof v.wingId !== 'string' || v.wingId.length === 0 || v.wingId.length > LIMITS.ID_MAX || !SLUG_RE.test(v.wingId)) return fail('bad setup.wingId');
  if (!isInt(v.shieldsLevel, 1, 5)) return fail('bad setup.shieldsLevel');
  if (!isInt(v.overdriveLevel, 1, 5)) return fail('bad setup.overdriveLevel');
  return {
    ok: true,
    value: {
      simVersion: v.simVersion,
      circuitIndex: v.circuitIndex,
      laps: v.laps,
      shipIndex: v.shipIndex,
      wingId: v.wingId,
      shieldsLevel: v.shieldsLevel,
      overdriveLevel: v.overdriveLevel
    }
  };
}

/**
 * The exportRun() package of a finished Time Trial.
 * @typedef {{ setup: RunSetupShape, tape: string, finishMs: number }} RunPackage
 */

/**
 * @param {unknown} v
 * @returns {Checked<RunPackage>}
 */
export function checkRunPackage(v) {
  if (!isObject(v)) return fail('run must be an object');
  const setup = checkRunSetup(v.setup);
  if (!setup.ok) return setup;
  if (typeof v.tape !== 'string' || v.tape.length === 0) return fail('run.tape must be a non-empty string');
  if (v.tape.length > LIMITS.TAPE_MAX_CHARS) return fail('run.tape is too long');
  if (!BASE64URL_RE.test(v.tape)) return fail('run.tape is not base64url');
  if (!isInt(v.finishMs, 1, LIMITS.FINISH_MS_MAX)) return fail('bad run.finishMs');
  return { ok: true, value: { setup: setup.value, tape: v.tape, finishMs: v.finishMs } };
}

/**
 * @typedef {Object} SubmitRunRequest
 * @property {number} v
 * @property {'submit-run'} type
 * @property {string} deviceId
 * @property {string} name          display name (the server filters it)
 * @property {RunPackage} run
 * @property {Array<{ t: number, s: number }>} [checkpoints]  optional claimed trajectory
 */

/**
 * @param {unknown} raw
 * @returns {Checked<SubmitRunRequest>}
 */
export function validateSubmitRun(raw) {
  if (!isObject(raw)) return fail('body must be a JSON object');
  if (raw.v !== PROTOCOL_VERSION) return fail(`unsupported protocol version ${describeVersion(raw.v)}`);
  if (raw.type !== MessageType.SUBMIT_RUN) return fail('type must be submit-run');
  const device = checkDeviceId(raw.deviceId);
  if (!device.ok) return device;
  if (typeof raw.name !== 'string' || raw.name.length > LIMITS.NAME_MAX * 4) return fail('name must be a short string');
  const run = checkRunPackage(raw.run);
  if (!run.ok) return run;
  /** @type {Array<{ t: number, s: number }>|undefined} */
  let checkpoints;
  if (raw.checkpoints !== undefined) {
    if (!Array.isArray(raw.checkpoints) || raw.checkpoints.length > LIMITS.CHECKPOINTS_MAX) return fail('checkpoints must be a short array');
    checkpoints = [];
    for (const c of raw.checkpoints) {
      if (!isObject(c) || !Number.isFinite(c.t) || !Number.isFinite(c.s)) return fail('checkpoint must be { t, s }');
      checkpoints.push({ t: c.t, s: c.s });
    }
  }
  return {
    ok: true,
    value: { v: PROTOCOL_VERSION, type: MessageType.SUBMIT_RUN, deviceId: device.value, name: raw.name, run: run.value, ...(checkpoints ? { checkpoints } : {}) }
  };
}

/**
 * @typedef {Object} LeaderboardQuery
 * @property {number} v
 * @property {'leaderboard-query'} type
 * @property {string} circuitId
 * @property {string} modeId
 * @property {number} laps
 * @property {'all'|'week'} period
 * @property {string} week          ISO week 'YYYY-Www' (current week when period is 'week' and none given)
 * @property {number} limit
 * @property {string|null} deviceId  to include "your row"
 */

/**
 * Validate a leaderboard query (from JSON or URL search params, where every
 * value arrives as a string).
 * @param {unknown} raw
 * @param {number} [now]  ms, for the default week
 * @returns {Checked<LeaderboardQuery>}
 */
export function validateLeaderboardQuery(raw, now = Date.now()) {
  if (!isObject(raw)) return fail('query must be an object');
  const v = raw.v === undefined ? PROTOCOL_VERSION : Number(raw.v);
  if (v !== PROTOCOL_VERSION) return fail('unsupported protocol version');
  const circuitId = raw.circuitId;
  if (typeof circuitId !== 'string' || circuitId.length === 0 || circuitId.length > LIMITS.ID_MAX || !SLUG_RE.test(circuitId)) return fail('bad circuitId');
  const modeId = raw.modeId === undefined ? 'TIME_TRIAL' : raw.modeId;
  if (typeof modeId !== 'string' || !RANKED_MODES.includes(modeId)) return fail('bad modeId');
  const laps = raw.laps === undefined ? 1 : Number(raw.laps);
  if (!isInt(laps, 1, LIMITS.LAPS_MAX)) return fail('bad laps');
  const period = raw.period === undefined ? Period.ALL_TIME : raw.period;
  if (period !== Period.ALL_TIME && period !== Period.WEEK) return fail('period must be all or week');
  let week = isoWeekKey(now);
  if (raw.week !== undefined && raw.week !== '') {
    if (typeof raw.week !== 'string' || !WEEK_RE.test(raw.week)) return fail('week must look like 2026-W50');
    week = raw.week;
  }
  const limit = raw.limit === undefined ? LIMITS.LEADERBOARD_DEFAULT : Number(raw.limit);
  if (!isInt(limit, 1, LIMITS.LEADERBOARD_MAX)) return fail(`limit must be 1-${LIMITS.LEADERBOARD_MAX}`);
  let deviceId = null;
  if (raw.deviceId !== undefined && raw.deviceId !== '') {
    const d = checkDeviceId(raw.deviceId);
    if (!d.ok) return d;
    deviceId = d.value;
  }
  return { ok: true, value: { v: PROTOCOL_VERSION, type: MessageType.LEADERBOARD_QUERY, circuitId, modeId, laps, period, week, limit, deviceId } };
}

/**
 * @param {unknown} raw
 * @returns {Checked<{ v: number, type: 'ghost-fetch', entryId: number }>}
 */
export function validateGhostFetch(raw) {
  if (!isObject(raw)) return fail('query must be an object');
  const entryId = typeof raw.entryId === 'string' && /^\d{1,12}$/.test(raw.entryId) ? Number(raw.entryId) : raw.entryId;
  if (!isInt(entryId, 1, Number.MAX_SAFE_INTEGER)) return fail('bad entryId');
  return { ok: true, value: { v: PROTOCOL_VERSION, type: MessageType.GHOST_FETCH, entryId: /** @type {number} */ (entryId) } };
}

/**
 * One leaderboard row.
 * @typedef {Object} LeaderboardEntry
 * @property {number} rank
 * @property {number} entryId     ghost id
 * @property {string} name
 * @property {number} timeMs      simulated (verified) time
 * @property {number} shipIndex
 * @property {number} createdAt   ms
 * @property {boolean} isYou
 */

/**
 * @typedef {Object} LeaderboardResponse
 * @property {number} v
 * @property {LeaderboardQuery} query
 * @property {LeaderboardEntry[]} entries
 * @property {LeaderboardEntry|null} you     your best on this board (may be outside the top N)
 * @property {number} total                  ranked players on the board
 */

/**
 * @typedef {Object} SubmitRunResponse
 * @property {number} v
 * @property {boolean} ok
 * @property {number} entryId
 * @property {number} timeMs        simulated time that was stored
 * @property {number} claimedMs
 * @property {string} name          the stored (filtered) display name
 * @property {{ all: number, week: number }} rank   your rank on each board after the submit
 * @property {boolean} personalBest whether this improved your all-time entry
 * @property {string} week
 */

/**
 * Error body returned with 4xx/5xx statuses.
 * @param {string} code      machine code, e.g. RUN_REJECTED, RATE_LIMITED
 * @param {string} message
 * @param {string[]} [reasons]
 */
export function errorBody(code, message, reasons = []) {
  return { v: PROTOCOL_VERSION, ok: false, error: { code, message: String(message).slice(0, 300), reasons: reasons.slice(0, 10).map((r) => String(r).slice(0, 200)) } };
}

/**
 * ISO-8601 week key 'YYYY-Www' (weeks start Monday, UTC).
 * @param {number} ms
 */
export function isoWeekKey(ms) {
  const d = new Date(ms);
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - dow); // Thursday of this week decides the year
  const year = day.getUTCFullYear();
  const week = Math.ceil(((day.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/**
 * Board key, e.g. 'neo_tokyo|TIME_TRIAL|2'.
 * @param {string} circuitId @param {string} modeId @param {number} laps
 */
export function boardKey(circuitId, modeId, laps) {
  return `${circuitId}|${modeId}|${laps}`;
}
