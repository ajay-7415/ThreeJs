// @ts-check
/**
 * CYBERDRIVE 2099 — Editor document: the track being edited, every change as an
 * undoable command, and cached geometry/validation for the views.
 *
 * Pure logic (no DOM, no Three.js). Edits keep the working definition inside the
 * schema limits so `toTrackDef()` always sanitizes; validation decides whether the
 * track can be raced.
 */

import { CommandStack, createSetCommand } from './commandStack.js';
import { sanitizeTrackDef, LIMITS, TRACK_FORMAT_VERSION, PALETTE_COUNT, WEATHER_IDS } from './trackSchema.js';
import { TrackSampler } from './trackGeometry.js';
import { validateTrack } from './trackValidator.js';
import { createFeature, snapFeature, clampFeature } from './featurePalette.js';

/** @typedef {import('./trackSchema.js').TrackDef} TrackDef */
/** @typedef {import('./trackSchema.js').ControlPoint} ControlPoint */
/** @typedef {import('./trackSchema.js').FeatureZone} FeatureZone */
/** @typedef {import('./trackSchema.js').FeatureType} FeatureType */
/** @typedef {{ kind: 'point'|'feature', index: number } | null} Selection */

/** Round to 1 cm like the codec does, so a saved track equals the edited one. */
const cm = (/** @type {number} */ v) => Math.round(v * 100) / 100;
const clampCoord = (/** @type {number} */ v) => cm(Math.max(-LIMITS.COORD_MAX, Math.min(LIMITS.COORD_MAX, v)));
const clampBank = (/** @type {number} */ v) => Math.round(Math.max(-LIMITS.BANK_MAX, Math.min(LIMITS.BANK_MAX, v)) * 1000) / 1000;

/**
 * Starter circuit: a wide flat ellipse whose first points form a straight-ish grid.
 * @returns {TrackDef}
 */
export function createStarterTrack() {
  const n = 16;
  const a = 240;
  const b = 360;
  /** @type {ControlPoint[]} */
  const controlPoints = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    controlPoints.push({ x: cm(a * Math.cos(t)), y: 0, z: cm(-b * Math.sin(t)), bank: 0 });
  }
  return {
    version: TRACK_FORMAT_VERSION,
    name: 'NEW CIRCUIT',
    author: 'PILOT',
    closed: true,
    paletteId: 0,
    weather: WEATHER_IDS[0],
    bankGain: 0.72,
    controlPoints,
    featureZones: []
  };
}

/** @param {ControlPoint[]} pts */
const clonePoints = (pts) => pts.map((p) => ({ x: p.x, y: p.y, z: p.z, bank: p.bank || 0 }));
/** @param {FeatureZone[]} zones */
const cloneZones = (zones) => zones.map((z) => ({ ...z }));

export class EditorDocument {
  /**
   * @param {{ def?: unknown, maxUndo?: number }} [opts]
   */
  constructor(opts = {}) {
    this.stack = new CommandStack({ maxDepth: opts.maxUndo ?? 200 });
    /** @type {TrackDef} */
    this.def = createStarterTrack();
    /** @type {Selection} */
    this.selection = null;
    /** Library id this document was loaded from / saved to (null = unsaved). */
    /** @type {string|null} */
    this.libraryId = null;
    this.revision = 0;
    /** @type {TrackSampler|null} */
    this._sampler = null;
    /** @type {import('./trackValidator.js').ValidationReport|null} */
    this._report = null;
    /** @type {Set<(doc: EditorDocument, reason: string) => void>} */
    this._listeners = new Set();
    this.stack.onChange((_state, reason) => this._changed(reason));
    if (opts.def !== undefined) {
      const res = this.load(opts.def);
      if (!res.ok) throw new RangeError(res.error);
    }
  }

  /** @param {(doc: EditorDocument, reason: string) => void} fn @returns {() => void} */
  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  /** @param {string} reason */
  _changed(reason) {
    this.revision++;
    this._sampler = null;
    this._report = null;
    // keep the selection pointing at something that exists
    const sel = this.selection;
    if (sel) {
      const len = sel.kind === 'point' ? this.def.controlPoints.length : this.def.featureZones.length;
      if (sel.index >= len) this.selection = len > 0 ? { kind: sel.kind, index: len - 1 } : null;
    }
    this._notify(reason);
  }

  /** @param {string} reason */
  _notify(reason) {
    for (const fn of this._listeners) {
      try {
        fn(this, reason);
      } catch (err) {
        console.error('[EditorDocument] listener failed', err);
      }
    }
  }

  /** Geometry of the current revision (lazy). */
  get sampler() {
    if (!this._sampler) this._sampler = new TrackSampler(this.def);
    return this._sampler;
  }

  get length() {
    return this.sampler.totalLength;
  }

  /** Validation of the current revision (lazy; the UI throttles how often it asks). */
  get report() {
    if (!this._report) this._report = validateTrack(this.def, { requireClosed: true });
    return this._report;
  }

  get dirty() {
    return this.stack.dirty;
  }

  // --- whole-document operations -------------------------------------------

  /**
   * Replace the document (load from library, import, draft). Clears history.
   * @param {unknown} raw
   * @param {{ libraryId?: string|null }} [opts]
   * @returns {{ ok: true } | { ok: false, error: string }}
   */
  load(raw, opts = {}) {
    const res = sanitizeTrackDef(raw);
    if (!res.ok) return { ok: false, error: res.error.message };
    this.def = res.value;
    this.def.controlPoints = clonePoints(this.def.controlPoints);
    this.def.featureZones = cloneZones(this.def.featureZones);
    this.libraryId = opts.libraryId ?? null;
    this.selection = null;
    this.stack.clear();
    this.stack.markSaved();
    this._changed('load');
    return { ok: true };
  }

  newTrack() {
    this.load(createStarterTrack());
  }

  /** Sanitized copy for saving, sharing and racing. */
  toTrackDef() {
    return sanitizeTrackDef(this.def);
  }

  markSaved(libraryId = this.libraryId) {
    this.libraryId = libraryId;
    this.stack.markSaved();
  }

  undo() {
    if (this.stack.canUndo) this.stack.undo();
  }

  redo() {
    if (this.stack.canRedo) this.stack.redo();
  }

  /** End a drag: the next edit starts a new undo step. */
  endDrag() {
    this.stack.sealMerge();
  }

  /** @param {Selection} sel */
  select(sel) {
    this.selection = sel;
    this._notify('select');
  }

  // --- control points ----------------------------------------------------------

  /**
   * @param {string} label
   * @param {ControlPoint[]} next
   * @param {string} [mergeKey]
   */
  _setPoints(label, next, mergeKey) {
    this.stack.execute(createSetCommand({
      label,
      mergeKey,
      get: () => clonePoints(this.def.controlPoints),
      set: (v) => { this.def.controlPoints = clonePoints(v); },
      value: next
    }));
  }

  /**
   * Move a point in the plan (x/z). Successive moves of one point merge into one undo step
   * until endDrag().
   * @param {number} i
   * @param {number} x
   * @param {number} z
   */
  movePoint(i, x, z) {
    const pts = this.def.controlPoints;
    if (!pts[i]) return;
    const nx = clampCoord(x);
    const nz = clampCoord(z);
    if (pts[i].x === nx && pts[i].z === nz) return;
    const next = clonePoints(pts);
    next[i].x = nx;
    next[i].z = nz;
    this._setPoints(`Move point ${i + 1}`, next, `move:${i}`);
  }

  /**
   * Set a point's height and/or authored bank (radians).
   * @param {number} i
   * @param {{ x?: number, y?: number, z?: number, bank?: number }} patch
   */
  setPoint(i, patch) {
    const pts = this.def.controlPoints;
    if (!pts[i]) return;
    const next = clonePoints(pts);
    const p = next[i];
    if (Number.isFinite(patch.x)) p.x = clampCoord(/** @type {number} */ (patch.x));
    if (Number.isFinite(patch.y)) p.y = clampCoord(/** @type {number} */ (patch.y));
    if (Number.isFinite(patch.z)) p.z = clampCoord(/** @type {number} */ (patch.z));
    if (Number.isFinite(patch.bank)) p.bank = clampBank(/** @type {number} */ (patch.bank));
    const q = pts[i];
    if (p.x === q.x && p.y === q.y && p.z === q.z && p.bank === (q.bank || 0)) return;
    this._setPoints(`Edit point ${i + 1}`, next, `edit:${i}`);
  }

  /**
   * Insert a point after point i: on the curve halfway to the next point, or at `at`
   * (plan position; height and bank still come from the curve).
   * @param {number} i
   * @param {{ x: number, z: number }} [at]
   * @returns {number} index of the new point, or -1 when full
   */
  insertPointAfter(i, at) {
    const pts = this.def.controlPoints;
    if (pts.length >= LIMITS.MAX_POINTS || !pts[i]) return -1;
    const n = pts.length;
    const last = !this.def.closed && i === n - 1;
    const sampler = this.sampler;
    const s0 = sampler.sAtControlPoint(i);
    const s1 = last ? Math.min(sampler.totalLength, s0 + 40) : sampler.sAtControlPoint(i + 1);
    const mid = { x: 0, y: 0, z: 0 };
    sampler.pointAt(last ? s1 : (s0 + s1) / 2, mid);
    const nb = last ? pts[i].bank || 0 : ((pts[i].bank || 0) + (pts[(i + 1) % n].bank || 0)) / 2;
    const next = clonePoints(pts);
    const px = at ? at.x : mid.x;
    const pz = at ? at.z : mid.z;
    next.splice(i + 1, 0, { x: clampCoord(px), y: clampCoord(mid.y), z: clampCoord(pz), bank: clampBank(nb) });
    // Feature zones are in metres along the track, so they keep their place.
    this._setPoints(`Insert point ${i + 2}`, next);
    this.select({ kind: 'point', index: i + 1 });
    return i + 1;
  }

  /**
   * @param {number} i
   * @returns {boolean} false when the track would drop below the minimum point count
   */
  deletePoint(i) {
    const pts = this.def.controlPoints;
    if (!pts[i] || pts.length <= LIMITS.MIN_POINTS) return false;
    const next = clonePoints(pts);
    next.splice(i, 1);
    this._setPoints(`Delete point ${i + 1}`, next);
    if (this.selection?.kind === 'point') {
      this.select({ kind: 'point', index: Math.min(i, next.length - 1) });
    }
    return true;
  }

  /**
   * Index of the control point at or before arc position s (the segment containing s).
   * @param {number} s
   */
  segmentAt(s) {
    const n = this.def.controlPoints.length;
    const sampler = this.sampler;
    let seg = 0;
    for (let i = 1; i < n; i++) {
      if (sampler.sAtControlPoint(i) <= s) seg = i;
      else break;
    }
    return seg;
  }

  // --- feature zones -------------------------------------------------------------

  /**
   * @param {string} label
   * @param {FeatureZone[]} next
   * @param {string} [mergeKey]
   */
  _setZones(label, next, mergeKey) {
    this.stack.execute(createSetCommand({
      label,
      mergeKey,
      get: () => cloneZones(this.def.featureZones),
      set: (v) => { this.def.featureZones = cloneZones(v); },
      value: next
    }));
  }

  /**
   * Place a new feature at arc position s, snapped to a legal spot when possible.
   * @param {FeatureType} type
   * @param {number} s
   * @returns {{ ok: boolean, index: number, moved: boolean, message: string }}
   */
  addFeature(type, s) {
    const zones = this.def.featureZones;
    if (zones.length >= LIMITS.MAX_FEATURES) {
      return { ok: false, index: -1, moved: false, message: `A track holds at most ${LIMITS.MAX_FEATURES} features.` };
    }
    const L = this.length;
    const candidate = createFeature(type, Math.max(0, Math.min(L - 10, s)));
    const snap = snapFeature(zones, candidate, L, { closed: this.def.closed });
    if (!snap.ok) {
      const why = snap.issues && snap.issues[0] ? snap.issues[0].message : 'no legal spot nearby';
      return { ok: false, index: -1, moved: false, message: `Cannot place ${type} here: ${why}` };
    }
    const next = cloneZones(zones);
    next.push(snap.zone);
    next.sort((a, b) => a.startS - b.startS);
    const index = next.indexOf(snap.zone);
    this._setZones(`Add ${type}`, next);
    this.select({ kind: 'feature', index });
    return { ok: true, index, moved: !!snap.moved, message: snap.moved ? `Placed ${type}, moved to a legal spot.` : `Placed ${type}.` };
  }

  /**
   * Change a feature (start/end/params). Values are clamped to the palette rules.
   * @param {number} i
   * @param {Partial<FeatureZone>} patch
   */
  setFeature(i, patch) {
    const zones = this.def.featureZones;
    if (!zones[i]) return;
    const merged = clampFeature(/** @type {FeatureZone} */ ({ ...zones[i], ...patch }));
    const L = this.length;
    if (merged.endS > L) {
      const span = merged.endS - merged.startS;
      merged.endS = Math.round(L * 10) / 10;
      merged.startS = Math.max(0, Math.round((merged.endS - span) * 10) / 10);
    }
    const next = cloneZones(zones);
    next[i] = merged;
    this._setZones(`Edit ${merged.type}`, next, `feature:${i}`);
  }

  /** @param {number} i */
  deleteFeature(i) {
    const zones = this.def.featureZones;
    if (!zones[i]) return;
    const next = cloneZones(zones);
    const [gone] = next.splice(i, 1);
    this._setZones(`Delete ${gone.type}`, next);
    this.select(null);
  }

  // --- track settings -------------------------------------------------------------

  /**
   * @param {{ name?: string, author?: string, paletteId?: number, weather?: string, bankGain?: number, closed?: boolean }} patch
   */
  setMeta(patch) {
    /** @type {Partial<TrackDef>} */
    const after = {};
    if (typeof patch.name === 'string') after.name = patch.name.slice(0, LIMITS.NAME_MAX);
    if (typeof patch.author === 'string') after.author = patch.author.slice(0, LIMITS.AUTHOR_MAX);
    if (Number.isInteger(patch.paletteId)) after.paletteId = Math.max(0, Math.min(PALETTE_COUNT - 1, /** @type {number} */ (patch.paletteId)));
    if (typeof patch.weather === 'string' && WEATHER_IDS.includes(patch.weather)) after.weather = patch.weather;
    if (Number.isFinite(patch.bankGain)) after.bankGain = Math.round(Math.max(0, Math.min(LIMITS.BANK_GAIN_MAX, /** @type {number} */ (patch.bankGain))) * 100) / 100;
    if (typeof patch.closed === 'boolean') after.closed = patch.closed;
    const keys = /** @type {Array<keyof TrackDef>} */ (Object.keys(after));
    if (keys.every((k) => this.def[k] === after[k])) return;
    /** @type {Partial<TrackDef>} */
    const before = {};
    for (const k of keys) /** @type {any} */ (before)[k] = this.def[k];
    const def = this.def;
    this.stack.execute({
      label: keys.length === 1 ? `Set ${keys[0]}` : 'Edit track settings',
      mergeKey: keys.length === 1 && (keys[0] === 'name' || keys[0] === 'author' || keys[0] === 'bankGain') ? `meta:${keys[0]}` : undefined,
      do: () => Object.assign(def, after),
      undo: () => Object.assign(def, before),
      merge(next) {
        const n = /** @type {any} */ (next);
        if (!n._metaAfter) return false;
        Object.assign(after, n._metaAfter);
        return true;
      },
      // exposed for merging consecutive text edits
      ...{ _metaAfter: after }
    });
  }
}
