// @ts-check
/**
 * CYBERDRIVE 2099 — Personal best laps per mode and circuit.
 *
 * Stores the best lap and the sector splits of that lap, which the race
 * session uses as the reference for live sector deltas. Kept in its own
 * versioned storage key so it never collides with the main save schema.
 */

import { CUSTOM_ID_PREFIX } from './customTrack.js';

export const PB_STORAGE_KEY = 'cyberdrive_personal_bests';
export const PB_VERSION = 1;
const MAX_ENTRIES = 256;
const MAX_LAP_MS = 60 * 60 * 1000;

/**
 * @typedef {object} PersonalBest
 * @property {number} lapMs
 * @property {number[]} sectorsMs  sector splits of the best lap
 * @property {number} shipIndex
 * @property {number} at           epoch ms when it was set
 */

/**
 * @typedef {{ getItem(k: string): string|null, setItem(k: string, v: string): void }} KeyValueStorage
 */

/** @returns {KeyValueStorage|null} */
function defaultStorage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const probe = '__cd_pb_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    return null; // private mode / disabled storage: keep bests in memory only
  }
}

/**
 * @param {string} modeId
 * @param {string} circuitId
 */
export function pbKey(modeId, circuitId) {
  return `${modeId}:${circuitId}`;
}

/**
 * @param {unknown} raw
 * @returns {PersonalBest|null}
 */
function cleanEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const r = /** @type {any} */ (raw);
  if (!Number.isInteger(r.lapMs) || r.lapMs <= 0 || r.lapMs > MAX_LAP_MS) return null;
  if (!Array.isArray(r.sectorsMs) || r.sectorsMs.length > 16) return null;
  if (!r.sectorsMs.every((ms) => Number.isInteger(ms) && ms > 0 && ms <= r.lapMs)) return null;
  const sum = r.sectorsMs.reduce((a, b) => a + b, 0);
  if (r.sectorsMs.length > 0 && sum !== r.lapMs) return null;
  return {
    lapMs: r.lapMs,
    sectorsMs: r.sectorsMs.slice(),
    shipIndex: Number.isInteger(r.shipIndex) ? r.shipIndex : 0,
    at: Number.isFinite(r.at) ? r.at : 0
  };
}

export class PersonalBestStore {
  /** @param {KeyValueStorage|null} [storage] */
  constructor(storage = defaultStorage()) {
    this.storage = storage;
    /** @type {Map<string, PersonalBest>} */
    this.entries = new Map();
    this._load();
  }

  /** Take over what is stored, for example by another tab, unless the lap known here is as fast. */
  _load() {
    if (!this.storage) return;
    let parsed;
    try {
      const text = this.storage.getItem(PB_STORAGE_KEY);
      if (!text) return;
      parsed = JSON.parse(text);
    } catch {
      return; // corrupt: start fresh, the next record overwrites it
    }
    if (!parsed || parsed.version !== PB_VERSION || typeof parsed.entries !== 'object' || parsed.entries === null) return;
    for (const [key, value] of Object.entries(parsed.entries)) {
      if (key.length > 96) continue;
      const entry = cleanEntry(value);
      const known = this.entries.get(key);
      if (entry && !(known && known.lapMs <= entry.lapMs)) this.entries.set(key, entry);
    }
    this._trim();
  }

  /** Every edit of a custom track makes a new circuit, so the oldest of those go first. */
  _trim() {
    const surplus = this.entries.size - MAX_ENTRIES;
    if (surplus <= 0) return;
    const isCustom = (/** @type {string} */ key) => key.includes(`:${CUSTOM_ID_PREFIX}`);
    const byWorth = [...this.entries].sort(([a, x], [b, y]) => Number(isCustom(b)) - Number(isCustom(a)) || x.at - y.at);
    for (const [key] of byWorth.slice(0, surplus)) this.entries.delete(key);
  }

  _persist() {
    if (!this.storage) return;
    try {
      this.storage.setItem(PB_STORAGE_KEY, JSON.stringify({ version: PB_VERSION, entries: Object.fromEntries(this.entries) }));
    } catch {
      // Quota or disabled storage: the in-memory value still serves this session.
    }
  }

  /**
   * @param {string} modeId
   * @param {string} circuitId
   * @returns {PersonalBest|null}
   */
  get(modeId, circuitId) {
    return this.entries.get(pbKey(modeId, circuitId)) || null;
  }

  /**
   * Record a lap; keeps it only if faster than the stored best.
   * @param {string} modeId
   * @param {string} circuitId
   * @param {{ lapMs: number, sectorsMs: number[], shipIndex?: number }} lap
   * @returns {boolean} true when it is a new personal best
   */
  submit(modeId, circuitId, lap) {
    const entry = cleanEntry({ ...lap, at: Date.now() });
    if (!entry) return false;
    this._load();
    const key = pbKey(modeId, circuitId);
    const prev = this.entries.get(key);
    if (prev && prev.lapMs <= entry.lapMs) return false;
    this.entries.set(key, entry);
    this._trim();
    this._persist();
    return true;
  }

  clear() {
    this.entries.clear();
    this._persist();
  }
}
