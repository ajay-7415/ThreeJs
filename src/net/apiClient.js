// @ts-check
/**
 * CYBERDRIVE 2099 — Leaderboard API client.
 *
 * Talks to the server at VITE_LEADERBOARD_URL. Without that setting, development
 * uses the local server (server/, http://localhost:8787), and a production build
 * has no server: it sends nothing and keeps times in this browser. Every request has a timeout; network
 * failures, timeouts, 429 and 5xx are retried with exponential backoff and
 * jitter. When the server cannot be reached, submissions and leaderboards
 * fall back to a local board in localStorage and the result says
 * `offline: true` so the UI can tell the player. Server rejections (a run
 * that failed verification, a refused name) are NOT hidden by the fallback.
 *
 * Identity is an anonymous random device id generated here and kept in
 * localStorage; there are no accounts and nothing personal is sent.
 */

import {
  PROTOCOL_VERSION, MessageType, LIMITS, Period, isoWeekKey, validateLeaderboardQuery
} from '../../shared/protocol.js';
import { validateGhost } from '../../shared/ghost.js';
import { CIRCUIT_REGISTRY } from '../track/circuitRegistry.js';

export const DEFAULT_API_BASE = 'http://localhost:8787';
export const DEVICE_ID_KEY = 'cyberdrive_device_id';
export const PLAYER_NAME_KEY = 'cyberdrive_player_name';
export const LOCAL_BOARD_KEY = 'cyberdrive_local_leaderboard';
const LOCAL_BOARD_MAX = 200;

/** @returns {string} server address, or '' when this build has no server */
export function resolveApiBase() {
  try {
    // Must stay the literal expression `import.meta.env`: Vite only rewrites that
    // exact text. Keep the type cast outside the complete expression.
    // @ts-ignore -- import.meta.env is provided by Vite
    const env = /** @type {any} */ (import.meta.env);
    const url = env && typeof env.VITE_LEADERBOARD_URL === 'string' ? env.VITE_LEADERBOARD_URL.trim() : '';
    if (url) return url.replace(/\/+$/, '');
    if (env && env.PROD) return '';
  } catch {
    // no import.meta.env outside Vite
  }
  return DEFAULT_API_BASE;
}

export class ApiError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, code?: string, reasons?: string[], network?: boolean }} [info]
   */
  constructor(message, info = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = info.status || 0;
    this.code = info.code || (info.network ? 'NETWORK' : 'ERROR');
    this.reasons = info.reasons || [];
    /** true when the server could not be reached (the offline fallback applies) */
    this.network = !!info.network;
  }
}

/**
 * @param {Storage|null} storage
 * @param {string} key
 */
function readJson(storage, key) {
  try {
    const text = storage?.getItem(key);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/**
 * @param {Storage|null} storage
 * @param {string} key
 * @param {any} value
 */
function writeJson(storage, key, value) {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or disabled
  }
}

/** @returns {Storage|null} */
function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Random, anonymous device id (base64url, 24 chars). */
export function generateDeviceId() {
  const bytes = new Uint8Array(16);
  const c = /** @type {any} */ (globalThis).crypto;
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `d_${btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

/**
 * Trim a list of runs evenly: every board (circuit + laps) keeps its fastest runs. Trimming by
 * time alone would delete the long circuits first.
 * @template {{ id: number, circuitId: string, laps: number, timeMs: number }} T
 * @param {T[]} runs
 * @param {number} max
 * @returns {T[]}
 */
function keepBestPerBoard(runs, max) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  const placed = [...runs].sort((a, b) => a.timeMs - b.timeMs || a.id - b.id).map((run) => {
    const key = `${run.circuitId}:${run.laps}`;
    const place = (counts.get(key) || 0) + 1;
    counts.set(key, place);
    return { run, place };
  });
  return placed.sort((a, b) => a.place - b.place).slice(0, max).map((p) => p.run);
}

/**
 * Leaderboard kept in localStorage when the server is unreachable. It only
 * holds this player's own runs and they are unverified, so the UI labels it.
 */
export class LocalLeaderboard {
  /** @param {Storage|null} storage */
  constructor(storage) {
    this.storage = storage;
  }

  /** @returns {Array<{ id: number, circuitId: string, laps: number, timeMs: number, shipIndex: number, name: string, createdAt: number, week: string }>} */
  _all() {
    const raw = readJson(this.storage, LOCAL_BOARD_KEY);
    if (!Array.isArray(raw)) return [];
    return raw.filter((e) => e && typeof e.circuitId === 'string' && Number.isInteger(e.laps)
      && Number.isFinite(e.timeMs) && e.timeMs > 0 && typeof e.name === 'string' && Number.isFinite(e.createdAt));
  }

  /**
   * @param {{ circuitId: string, laps: number, timeMs: number, shipIndex: number, name: string, now: number }} run
   */
  submit(run) {
    const all = this._all();
    const id = all.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1;
    const prevBest = this._best(all, run.circuitId, run.laps, null);
    all.push({ id, circuitId: run.circuitId, laps: run.laps, timeMs: run.timeMs, shipIndex: run.shipIndex, name: run.name, createdAt: run.now, week: isoWeekKey(run.now) });
    writeJson(this.storage, LOCAL_BOARD_KEY, keepBestPerBoard(all, LOCAL_BOARD_MAX));
    const q = { circuitId: run.circuitId, laps: run.laps };
    return {
      entryId: id,
      personalBest: !prevBest || run.timeMs < prevBest.timeMs,
      rank: { all: this._rankOf(id, { ...q, period: Period.ALL_TIME, week: '' }), week: this._rankOf(id, { ...q, period: Period.WEEK, week: isoWeekKey(run.now) }) },
      week: isoWeekKey(run.now)
    };
  }

  /**
   * @param {any[]} all @param {string} circuitId @param {number} laps @param {string|null} week
   */
  _best(all, circuitId, laps, week) {
    let best = null;
    for (const e of all) {
      if (e.circuitId !== circuitId || e.laps !== laps || (week && e.week !== week)) continue;
      if (!best || e.timeMs < best.timeMs) best = e;
    }
    return best;
  }

  /**
   * @param {number} id
   * @param {{ circuitId: string, laps: number, period: string, week: string }} q
   */
  _rankOf(id, q) {
    const rows = this._rows(q);
    const i = rows.findIndex((e) => e.id === id);
    return i + 1;
  }

  /** @param {{ circuitId: string, laps: number, period: string, week: string }} q */
  _rows(q) {
    return this._all()
      .filter((e) => e.circuitId === q.circuitId && e.laps === q.laps && (q.period !== Period.WEEK || e.week === q.week))
      .sort((a, b) => a.timeMs - b.timeMs || a.id - b.id);
  }

  /**
   * Same shape as the server's leaderboard response.
   * @param {import('../../shared/protocol.js').LeaderboardQuery} q
   */
  query(q) {
    const rows = this._rows(q);
    /** @type {import('../../shared/protocol.js').LeaderboardEntry[]} */
    const entries = rows.slice(0, q.limit).map((e, i) => ({
      rank: i + 1, entryId: e.id, name: e.name, timeMs: e.timeMs, shipIndex: e.shipIndex, createdAt: e.createdAt, isYou: true
    }));
    return { entries, you: entries[0] || null, total: rows.length };
  }
}

/**
 * @typedef {Object} ApiClientOptions
 * @property {string} [baseUrl]      '' = no server, local times only
 * @property {typeof fetch} [fetchImpl]
 * @property {number} [timeoutMs]
 * @property {number} [retries]      extra attempts after the first
 * @property {number} [backoffMs]    first retry delay
 * @property {(ms: number) => Promise<void>} [sleep]
 * @property {() => number} [random]
 * @property {() => number} [now]
 * @property {Storage|null} [storage]
 */

export class ApiClient {
  /** @param {ApiClientOptions} [opts] */
  constructor(opts = {}) {
    this.baseUrl = (opts.baseUrl ?? resolveApiBase()).replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl || ((...args) => fetch(...args));
    this.timeoutMs = opts.timeoutMs ?? 4000;
    this.retries = opts.retries ?? 2;
    this.backoffMs = opts.backoffMs ?? 300;
    this.sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = opts.random || Math.random;
    this.now = opts.now || (() => Date.now());
    this.storage = opts.storage === undefined ? defaultStorage() : opts.storage;
    this.local = new LocalLeaderboard(this.storage);
    /** Last known reachability, for the UI. */
    this.online = this.hasServer;
  }

  /** false when this build has no leaderboard server: nothing is ever sent. */
  get hasServer() {
    return this.baseUrl !== '';
  }

  /** Anonymous id for this browser, created on first use. */
  get deviceId() {
    let id = null;
    try {
      id = this.storage?.getItem(DEVICE_ID_KEY) || null;
    } catch {
      id = null;
    }
    if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
      id = generateDeviceId();
      try {
        this.storage?.setItem(DEVICE_ID_KEY, id);
      } catch {
        // not persisted: a new id next session
      }
    }
    return id;
  }

  get playerName() {
    try {
      return (this.storage?.getItem(PLAYER_NAME_KEY) || '').slice(0, LIMITS.NAME_MAX);
    } catch {
      return '';
    }
  }

  set playerName(name) {
    try {
      this.storage?.setItem(PLAYER_NAME_KEY, String(name).slice(0, LIMITS.NAME_MAX));
    } catch {
      // ignore
    }
  }

  /**
   * One HTTP call with timeout and retries. Resolves with the parsed JSON body.
   * @param {'GET'|'POST'} method
   * @param {string} path
   * @param {any} [body]
   */
  async request(method, path, body) {
    if (!this.hasServer) throw new ApiError('no leaderboard server', { code: 'NO_SERVER', network: true });
    let attempt = 0;
    for (;;) {
      try {
        const res = await this._once(method, path, body);
        this.online = true;
        return res;
      } catch (err) {
        const e = /** @type {ApiError} */ (err);
        const retryable = e.network || e.status === 429 || e.status >= 500;
        if (!retryable || attempt >= this.retries) {
          if (e.network || e.status >= 500) this.online = false;
          throw e;
        }
        const retryAfter = /** @type {any} */ (e).retryAfterMs || 0;
        const backoff = this.backoffMs * 2 ** attempt * (0.5 + this.random() * 0.5);
        await this.sleep(Math.min(5000, Math.max(backoff, retryAfter)));
        attempt++;
      }
    }
  }

  /**
   * @param {'GET'|'POST'} method
   * @param {string} path
   * @param {any} [body]
   */
  async _once(method, path, body) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctrl?.abort(), this.timeoutMs);
    /** @type {Response} */
    let res;
    let data = null;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl?.signal
      });
      // Read the body under the same timeout: a server can stall after sending its headers.
      data = await res.json().catch((err) => {
        if (err?.name === 'AbortError') throw err;
        return null; // not JSON
      });
    } catch (err) {
      const aborted = /** @type {any} */ (err)?.name === 'AbortError';
      throw new ApiError(aborted ? 'leaderboard server timed out' : 'leaderboard server unreachable', { network: true });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      const info = data && data.error ? data.error : {};
      const e = new ApiError(info.message || `HTTP ${res.status}`, { status: res.status, code: info.code, reasons: info.reasons });
      const ra = Number(res.headers?.get?.('Retry-After'));
      if (Number.isFinite(ra) && ra > 0) /** @type {any} */ (e).retryAfterMs = ra * 1000;
      throw e;
    }
    if (!data || typeof data !== 'object') throw new ApiError('bad response from leaderboard server', { status: res.status, code: 'BAD_RESPONSE' });
    return data;
  }

  health() {
    return this.request('GET', '/api/v1/health');
  }

  /**
   * Submit a finished Time Trial (raceSession.exportRun()). Falls back to the
   * local board when the server is unreachable.
   * @param {import('../../shared/protocol.js').RunPackage} run
   * @param {{ name: string, checkpoints?: Array<{ t: number, s: number }> }} opts
   * @returns {Promise<{ offline: boolean, entryId: number, timeMs: number, name: string, rank: { all: number, week: number }, personalBest: boolean, week: string, circuitId: string, laps: number }>}
   */
  async submitRun(run, opts) {
    if (!this.hasServer) return this._submitLocal(run, opts.name);
    const body = {
      v: PROTOCOL_VERSION,
      type: MessageType.SUBMIT_RUN,
      deviceId: this.deviceId,
      name: opts.name,
      run,
      ...(opts.checkpoints ? { checkpoints: opts.checkpoints } : {})
    };
    try {
      const res = await this.request('POST', '/api/v1/runs', body);
      return { offline: false, ...res };
    } catch (err) {
      if (!(err instanceof ApiError) || (!err.network && err.status < 500)) throw err;
      return this._submitLocal(run, opts.name);
    }
  }

  /**
   * @param {import('../../shared/protocol.js').RunPackage} run
   * @param {string} rawName
   */
  _submitLocal(run, rawName) {
    const circuit = CIRCUIT_REGISTRY[run.setup.circuitIndex];
    const circuitId = circuit ? circuit.id : 'unknown';
    const name = String(rawName || 'YOU').trim().toUpperCase().slice(0, LIMITS.NAME_MAX) || 'YOU';
    const local = this.local.submit({ circuitId, laps: run.setup.laps, timeMs: run.finishMs, shipIndex: run.setup.shipIndex, name, now: this.now() });
    return { offline: true, ...local, timeMs: run.finishMs, name, circuitId, laps: run.setup.laps };
  }

  /**
   * @param {{ circuitId: string, laps?: number, period?: 'all'|'week', week?: string, limit?: number }} q
   * @returns {Promise<{ offline: boolean, entries: import('../../shared/protocol.js').LeaderboardEntry[], you: import('../../shared/protocol.js').LeaderboardEntry|null, total: number }>}
   */
  async leaderboard(q) {
    const checked = validateLeaderboardQuery({ ...q, deviceId: this.hasServer ? this.deviceId : undefined }, this.now());
    if (!checked.ok) throw new ApiError(checked.error, { code: 'BAD_REQUEST' });
    const v = checked.value;
    if (!this.hasServer) return { offline: true, ...this.local.query(v) };
    const params = new URLSearchParams({
      circuitId: v.circuitId, modeId: v.modeId, laps: String(v.laps), period: v.period, week: v.week, limit: String(v.limit), deviceId: /** @type {string} */ (v.deviceId)
    });
    try {
      const res = await this.request('GET', `/api/v1/leaderboard?${params}`);
      return { offline: false, entries: res.entries || [], you: res.you || null, total: Number(res.total) || 0 };
    } catch (err) {
      if (!(err instanceof ApiError) || (!err.network && err.status < 500)) throw err;
      return { offline: true, ...this.local.query(v) };
    }
  }

  /**
   * Download a leaderboard ghost (validated).
   * @param {number} entryId
   * @returns {Promise<import('../../shared/ghost.js').GhostPackage>}
   */
  async ghost(entryId) {
    if (!Number.isInteger(entryId) || entryId < 1) throw new ApiError('bad ghost id', { code: 'BAD_REQUEST' });
    const res = await this.request('GET', `/api/v1/ghosts/${entryId}`);
    const g = validateGhost(res.ghost);
    if (!g.ok) throw new ApiError(`invalid ghost: ${g.error}`, { code: 'BAD_RESPONSE' });
    return g.value;
  }
}

export const apiClient = new ApiClient();
