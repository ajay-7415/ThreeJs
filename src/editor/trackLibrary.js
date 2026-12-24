// @ts-check
/**
 * CYBERDRIVE 2099 — Local Custom Track Library
 * GEMINI.md §2 Standard: storage wrapped in try/catch, versioned, validated on load.
 *
 * - Storage is injected (anything with getItem/setItem, e.g. window.localStorage); pass null
 *   for a memory-only library (private mode, tests).
 * - Every entry is re-sanitized on load; bad entries are dropped individually and counted.
 * - An unreadable blob is copied to `<key>.corrupt` before being replaced, so nothing is lost.
 * - A blob written by a newer game version makes the library read-only instead of clobbering it.
 * - Writes are atomic: when setItem throws (quota, private mode) the in-memory state is unchanged.
 *
 * Pure logic: no DOM, no Three.js.
 */

import { sanitizeTrackDef, fail, LIMITS } from './trackSchema.js';

/** @typedef {import('./trackSchema.js').TrackDef} TrackDef */
/**
 * @template T
 * @typedef {import('./trackSchema.js').Result<T>} Result
 */

/**
 * @typedef {object} StorageLike
 * @property {(key: string) => string | null} getItem
 * @property {(key: string, value: string) => void} setItem
 *
 * @typedef {object} LibraryEntry
 * @property {string} id
 * @property {number} createdAt
 * @property {number} updatedAt
 * @property {TrackDef} def
 *
 * @typedef {object} TrackSummary
 * @property {string} id
 * @property {string} name
 * @property {string} author
 * @property {number} createdAt
 * @property {number} updatedAt
 * @property {number} pointCount
 * @property {number} featureCount
 *
 * @typedef {object} LibraryStatus
 * @property {boolean} persistent False when there is no usable storage (memory only).
 * @property {boolean} readOnly True when the stored library is from a newer version.
 * @property {string | null} loadError CORRUPT | NEWER_VERSION | READ_FAILED, or null.
 * @property {number} dropped Entries discarded on load because they failed validation.
 */

export const LIBRARY_VERSION = 1;
export const LIBRARY_KEY = 'CYBERDRIVE_2099_TRACK_LIBRARY';
export const DEFAULT_MAX_TRACKS = 50;

export const LIBRARY_ERRORS = Object.freeze({
  NOT_FOUND: 'NOT_FOUND',
  LIBRARY_FULL: 'LIBRARY_FULL',
  READ_ONLY: 'READ_ONLY',
  STORAGE_WRITE_FAILED: 'STORAGE_WRITE_FAILED',
  INVALID_TRACK: 'INVALID_TRACK'
});

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** @param {TrackDef} def @returns {TrackDef} */
const cloneDef = (def) => JSON.parse(JSON.stringify(def));

let _idCounter = 0;
/** @param {number} now */
function defaultMakeId(now) {
  const g = /** @type {any} */ (globalThis);
  if (g.crypto && typeof g.crypto.randomUUID === 'function') return `trk-${g.crypto.randomUUID()}`;
  _idCounter = (_idCounter + 1) % 1679616;
  return `trk-${now.toString(36)}-${_idCounter.toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

export class TrackLibrary {
  /**
   * @param {{
   *   storage?: StorageLike | null,
   *   key?: string,
   *   maxTracks?: number,
   *   now?: () => number,
   *   makeId?: () => string
   * }} [opts]
   */
  constructor(opts = {}) {
    this.storage = opts.storage || null;
    this.key = opts.key || LIBRARY_KEY;
    this.maxTracks = opts.maxTracks === undefined ? DEFAULT_MAX_TRACKS : opts.maxTracks;
    if (!Number.isInteger(this.maxTracks) || this.maxTracks < 1) throw new RangeError('maxTracks must be a positive integer');
    this._now = opts.now || (() => Date.now());
    this._makeId = opts.makeId || (() => defaultMakeId(this._now()));
    /** @type {LibraryEntry[]} */
    this._entries = [];
    /** The stored text `_entries` belongs to. @type {string | null} */
    this._stored = null;
    /** @type {LibraryStatus} */
    this._status = { persistent: false, readOnly: false, loadError: null, dropped: 0 };
    this.reload();
  }

  /** @returns {LibraryStatus} */
  get status() {
    return { ...this._status };
  }

  get count() {
    return this._entries.length;
  }

  get isFull() {
    return this._entries.length >= this.maxTracks;
  }

  /** Re-read storage, replacing the in-memory state. */
  reload() {
    this._entries = [];
    this._status = { persistent: !!this.storage, readOnly: false, loadError: null, dropped: 0 };
    if (!this.storage) return;

    let raw;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      this._status.persistent = false;
      this._status.loadError = 'READ_FAILED';
      return;
    }
    this._stored = raw ?? null;
    if (raw === null || raw === undefined) return;

    let parsed;
    try {
      parsed = JSON.parse(String(raw));
    } catch {
      parsed = undefined;
    }
    const valid = parsed && typeof parsed === 'object' && Number.isInteger(parsed.version) &&
      parsed.version >= 1 && Array.isArray(parsed.tracks);
    if (!valid) {
      this._status.loadError = 'CORRUPT';
      this._backupCorrupt(String(raw));
      return;
    }
    if (parsed.version > LIBRARY_VERSION) {
      this._status.loadError = 'NEWER_VERSION';
      this._status.readOnly = true;
    }

    /** @type {Set<string>} */
    const seen = new Set();
    for (const e of parsed.tracks) {
      const entry = this._validateEntry(e, seen);
      if (entry) {
        seen.add(entry.id);
        this._entries.push(entry);
      } else {
        this._status.dropped++;
      }
    }
    this._sort();
    if (this._entries.length > this.maxTracks) {
      this._status.dropped += this._entries.length - this.maxTracks;
      this._entries.length = this.maxTracks;
    }
  }

  /** Another tab may have saved since: change its list, not the one from before. */
  _refresh() {
    let raw;
    try {
      raw = this.storage?.getItem(this.key) ?? null;
    } catch {
      return;
    }
    if (raw !== null && raw !== this._stored) this.reload();
  }

  /**
   * @param {unknown} e
   * @param {Set<string>} seen
   * @returns {LibraryEntry | null}
   */
  _validateEntry(e, seen) {
    if (!e || typeof e !== 'object') return null;
    const r = /** @type {Record<string, unknown>} */ (e);
    if (typeof r.id !== 'string' || !ID_PATTERN.test(r.id) || seen.has(r.id)) return null;
    const createdAt = r.createdAt;
    const updatedAt = r.updatedAt;
    if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) return null;
    if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return null;
    const def = sanitizeTrackDef(r.def);
    if (!def.ok) return null;
    return { id: r.id, createdAt, updatedAt, def: def.value };
  }

  /** @param {string} raw */
  _backupCorrupt(raw) {
    try {
      /** @type {StorageLike} */ (this.storage).setItem(`${this.key}.corrupt`, raw);
    } catch {
      // Best effort only.
    }
  }

  _sort() {
    this._entries.sort((a, b) => b.updatedAt - a.updatedAt || a.def.name.localeCompare(b.def.name));
  }

  /**
   * Persist `next` and adopt it only if the write succeeded.
   * @param {LibraryEntry[]} next
   * @returns {Result<true>}
   */
  _commit(next) {
    if (this._status.readOnly) {
      return fail(LIBRARY_ERRORS.READ_ONLY, 'saved tracks come from a newer game version and cannot be changed here');
    }
    if (this.storage) {
      try {
        const text = JSON.stringify({ version: LIBRARY_VERSION, tracks: next });
        this.storage.setItem(this.key, text);
        this._stored = text;
        this._status.persistent = true;
        this._status.loadError = null;
      } catch (e) {
        return fail(LIBRARY_ERRORS.STORAGE_WRITE_FAILED,
          `could not write saved tracks (${/** @type {Error} */ (e)?.name || 'error'}); storage may be full or disabled`);
      }
    }
    this._entries = next;
    this._sort();
    return { ok: true, value: true };
  }

  /** @param {LibraryEntry} e @returns {TrackSummary} */
  _summary(e) {
    return {
      id: e.id,
      name: e.def.name,
      author: e.def.author,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
      pointCount: e.def.controlPoints.length,
      featureCount: e.def.featureZones.length
    };
  }

  /** @returns {TrackSummary[]} Most recently updated first. */
  list() {
    return this._entries.map((e) => this._summary(e));
  }

  /**
   * @param {string} id
   * @returns {Result<TrackDef>} a copy; editing it does not change the library
   */
  load(id) {
    const e = this._entries.find((x) => x.id === id);
    if (!e) return fail(LIBRARY_ERRORS.NOT_FOUND, `no saved track with id "${id}"`);
    return { ok: true, value: cloneDef(e.def) };
  }

  /**
   * Save a new track, or overwrite an existing one when `opts.id` is given.
   * @param {unknown} track
   * @param {{id?: string}} [opts]
   * @returns {Result<TrackSummary>}
   */
  save(track, opts = {}) {
    const clean = sanitizeTrackDef(track);
    if (!clean.ok) return fail(LIBRARY_ERRORS.INVALID_TRACK, clean.error.message, clean.error.path);
    this._refresh();
    const now = this._now();
    const next = this._entries.slice();
    /** @type {LibraryEntry} */
    let entry;
    if (opts.id !== undefined) {
      const idx = next.findIndex((x) => x.id === opts.id);
      if (idx < 0) return fail(LIBRARY_ERRORS.NOT_FOUND, `no saved track with id "${opts.id}"`);
      entry = { ...next[idx], updatedAt: now, def: clean.value };
      next[idx] = entry;
    } else {
      if (next.length >= this.maxTracks) {
        return fail(LIBRARY_ERRORS.LIBRARY_FULL, `the library holds at most ${this.maxTracks} tracks; delete one first`);
      }
      let id = this._makeId();
      for (let tries = 0; (!ID_PATTERN.test(id) || next.some((x) => x.id === id)) && tries < 8; tries++) {
        id = defaultMakeId(now);
      }
      entry = { id, createdAt: now, updatedAt: now, def: clean.value };
      next.push(entry);
    }
    const res = this._commit(next);
    if (!res.ok) return res;
    return { ok: true, value: this._summary(entry) };
  }

  /**
   * @param {string} id
   * @param {string} name
   * @returns {Result<TrackSummary>}
   */
  rename(id, name) {
    this._refresh();
    const idx = this._entries.findIndex((x) => x.id === id);
    if (idx < 0) return fail(LIBRARY_ERRORS.NOT_FOUND, `no saved track with id "${id}"`);
    if (typeof name !== 'string' || name.trim().length === 0) {
      return fail(LIBRARY_ERRORS.INVALID_TRACK, 'name must be a non-empty string', 'name');
    }
    if (Array.from(name.trim()).length > LIMITS.NAME_MAX) {
      return fail(LIBRARY_ERRORS.INVALID_TRACK, `name is longer than ${LIMITS.NAME_MAX} characters`, 'name');
    }
    const clean = sanitizeTrackDef({ ...this._entries[idx].def, name });
    if (!clean.ok) return fail(LIBRARY_ERRORS.INVALID_TRACK, clean.error.message, clean.error.path);
    const next = this._entries.slice();
    const entry = { ...next[idx], updatedAt: this._now(), def: clean.value };
    next[idx] = entry;
    const res = this._commit(next);
    if (!res.ok) return res;
    return { ok: true, value: this._summary(entry) };
  }

  /**
   * @param {string} id
   * @returns {Result<true>}
   */
  delete(id) {
    this._refresh();
    const next = this._entries.filter((x) => x.id !== id);
    if (next.length === this._entries.length) return fail(LIBRARY_ERRORS.NOT_FOUND, `no saved track with id "${id}"`);
    return this._commit(next);
  }
}
