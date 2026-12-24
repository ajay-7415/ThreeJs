/**
 * CYBERDRIVE 2099 — Phase 9 Track Editor: local track library
 * Normal CRUD plus broken storage: throwing reads/writes, corrupt blobs, newer versions,
 * partially invalid entries, and no storage at all.
 */

import { describe, it, expect } from 'vitest';
import { TrackLibrary, LIBRARY_KEY, LIBRARY_VERSION, LIBRARY_ERRORS } from '../src/editor/trackLibrary.js';
import { sanitizeTrackDef } from '../src/editor/trackSchema.js';
import { makeOvalTrack } from './helpers/editorFixtures.js';

class MemoryStorage {
  constructor(initial = {}) {
    this.map = new Map(Object.entries(initial));
    this.failWrites = false;
    this.failReads = false;
    this.writes = 0;
  }
  getItem(k) {
    if (this.failReads) throw new Error('SecurityError');
    return this.map.has(k) ? this.map.get(k) : null;
  }
  setItem(k, v) {
    if (this.failWrites) {
      const e = new Error('quota');
      e.name = 'QuotaExceededError';
      throw e;
    }
    this.writes++;
    this.map.set(k, String(v));
  }
}

function makeLib(storage = new MemoryStorage(), extra = {}) {
  let t = 1000;
  let n = 0;
  return new TrackLibrary({ storage, now: () => (t += 10), makeId: () => `id-${++n}`, ...extra });
}

const named = (name) => ({ ...makeOvalTrack(), name });

describe('Phase 9 editor — track library CRUD', () => {
  it('saves, lists (newest first), loads copies, renames and deletes', () => {
    const storage = new MemoryStorage();
    const lib = makeLib(storage);
    const a = lib.save(named('ALPHA'));
    const b = lib.save(named('BRAVO'));
    expect(a.ok && b.ok).toBe(true);
    expect(lib.list().map((s) => s.name)).toEqual(['BRAVO', 'ALPHA']);
    expect(lib.list()[0]).toMatchObject({ id: 'id-2', author: 'VITEST', pointCount: 24, featureCount: 5 });

    const loaded = lib.load('id-1');
    expect(loaded.value).toEqual(sanitizeTrackDef(named('ALPHA')).value);
    loaded.value.name = 'MUTATED';
    expect(lib.load('id-1').value.name).toBe('ALPHA');

    expect(lib.rename('id-1', '  ALPHA PRIME ').value.name).toBe('ALPHA PRIME');
    expect(lib.list()[0].name).toBe('ALPHA PRIME'); // rename bumps updatedAt

    const over = lib.save(named('BRAVO 2'), { id: 'id-2' });
    expect(over.value.id).toBe('id-2');
    expect(lib.count).toBe(2);

    expect(lib.delete('id-1').ok).toBe(true);
    expect(lib.list().map((s) => s.id)).toEqual(['id-2']);

    const reopened = makeLib(storage);
    expect(reopened.list().map((s) => s.name)).toEqual(['BRAVO 2']);
    expect(JSON.parse(storage.map.get(LIBRARY_KEY)).version).toBe(LIBRARY_VERSION);
  });

  it('returns typed errors for unknown ids, invalid tracks and bad names', () => {
    const lib = makeLib();
    expect(lib.load('nope').error.code).toBe(LIBRARY_ERRORS.NOT_FOUND);
    expect(lib.delete('nope').error.code).toBe(LIBRARY_ERRORS.NOT_FOUND);
    expect(lib.rename('nope', 'X').error.code).toBe(LIBRARY_ERRORS.NOT_FOUND);
    expect(lib.save(named('X'), { id: 'nope' }).error.code).toBe(LIBRARY_ERRORS.NOT_FOUND);
    expect(lib.save({ controlPoints: [] }).error.code).toBe(LIBRARY_ERRORS.INVALID_TRACK);
    lib.save(named('OK'));
    expect(lib.rename('id-1', '   ').error.code).toBe(LIBRARY_ERRORS.INVALID_TRACK);
    expect(lib.rename('id-1', 'X'.repeat(40)).error.code).toBe(LIBRARY_ERRORS.INVALID_TRACK);
  });

  it('enforces the max track count', () => {
    const lib = makeLib(new MemoryStorage(), { maxTracks: 2 });
    lib.save(named('A'));
    lib.save(named('B'));
    expect(lib.isFull).toBe(true);
    expect(lib.save(named('C')).error.code).toBe(LIBRARY_ERRORS.LIBRARY_FULL);
    expect(lib.save(named('B2'), { id: 'id-2' }).ok).toBe(true); // overwriting is still allowed
    expect(() => new TrackLibrary({ maxTracks: 0 })).toThrow(RangeError);
  });

  it('never hands out a colliding id', () => {
    const lib = new TrackLibrary({ storage: new MemoryStorage(), makeId: () => 'same' });
    const a = lib.save(named('A'));
    const b = lib.save(named('B'));
    expect(a.value.id).toBe('same');
    expect(b.value.id).not.toBe('same');
  });
});

describe('Phase 9 editor — track library with broken storage', () => {
  it('works memory-only without storage', () => {
    const lib = new TrackLibrary({ storage: null });
    expect(lib.status.persistent).toBe(false);
    expect(lib.save(named('A')).ok).toBe(true);
    expect(lib.count).toBe(1);
  });

  it('survives a throwing getItem', () => {
    const storage = new MemoryStorage();
    storage.failReads = true;
    const lib = makeLib(storage);
    expect(lib.status).toMatchObject({ persistent: false, loadError: 'READ_FAILED' });
    expect(lib.list()).toEqual([]);
  });

  it('keeps memory state unchanged when setItem throws (quota)', () => {
    const storage = new MemoryStorage();
    const lib = makeLib(storage);
    lib.save(named('KEEP'));
    storage.failWrites = true;
    const r = lib.save(named('LOST'));
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe(LIBRARY_ERRORS.STORAGE_WRITE_FAILED);
    expect(r.error.message).toMatch(/QuotaExceededError/);
    expect(lib.delete('id-1').ok).toBe(false);
    expect(lib.rename('id-1', 'NEW').ok).toBe(false);
    expect(lib.list().map((s) => s.name)).toEqual(['KEEP']);
    storage.failWrites = false;
    expect(lib.save(named('LATER')).ok).toBe(true);
    expect(makeLib(storage).count).toBe(2);
  });

  it('backs up a corrupt blob and starts empty', () => {
    for (const junk of ['{not json', '"a string"', '{"version":1}', '{"version":"1","tracks":[]}', 'null']) {
      const storage = new MemoryStorage({ [LIBRARY_KEY]: junk });
      const lib = makeLib(storage);
      expect(lib.status.loadError).toBe('CORRUPT');
      expect(lib.count).toBe(0);
      expect(storage.map.get(`${LIBRARY_KEY}.corrupt`)).toBe(junk);
      expect(lib.save(named('FRESH')).ok).toBe(true);
      expect(lib.status.loadError).toBeNull();
    }
  });

  it('drops invalid entries individually and keeps the rest', () => {
    const good = { id: 'ok-1', createdAt: 1, updatedAt: 2, def: makeOvalTrack() };
    const blob = {
      version: 1,
      tracks: [
        good,
        { ...good }, // duplicate id
        { id: 'bad id!', createdAt: 1, updatedAt: 1, def: makeOvalTrack() },
        { id: 'no-time', createdAt: 'x', updatedAt: 1, def: makeOvalTrack() },
        { id: 'bad-def', createdAt: 1, updatedAt: 1, def: { ...makeOvalTrack(), paletteId: 99 } },
        null,
        42
      ]
    };
    const lib = makeLib(new MemoryStorage({ [LIBRARY_KEY]: JSON.stringify(blob) }));
    expect(lib.list().map((s) => s.id)).toEqual(['ok-1']);
    expect(lib.status.dropped).toBe(6);
    expect(lib.status.loadError).toBeNull();
  });

  it('drops an entry whose fields cannot even be printed', () => {
    const hostile = JSON.parse('{"toString":1}');
    const entry = (id, extra) => ({ id, createdAt: 1, updatedAt: 1, def: { ...makeOvalTrack(), ...extra } });
    const tracks = [entry('good'), entry('type', { featureZones: [{ type: hostile, startS: 200, endS: 300 }] }), entry('weather', { weather: hostile })];
    const lib = makeLib(new MemoryStorage({ [LIBRARY_KEY]: JSON.stringify({ version: LIBRARY_VERSION, tracks }) }));
    expect(lib.list().map((e) => e.id)).toEqual(['good']);
    expect(lib.status.dropped).toBe(2);
  });

  it('trims a stored library that exceeds maxTracks, keeping the newest', () => {
    const tracks = [1, 2, 3, 4].map((i) => ({ id: `t${i}`, createdAt: i, updatedAt: i, def: named(`T${i}`) }));
    const lib = makeLib(new MemoryStorage({ [LIBRARY_KEY]: JSON.stringify({ version: 1, tracks }) }), { maxTracks: 2 });
    expect(lib.list().map((s) => s.id)).toEqual(['t4', 't3']);
    expect(lib.status.dropped).toBe(2);
  });

  it('opens a newer-version library read-only instead of overwriting it', () => {
    const blob = JSON.stringify({ version: LIBRARY_VERSION + 1, tracks: [{ id: 'x', createdAt: 1, updatedAt: 1, def: makeOvalTrack() }] });
    const storage = new MemoryStorage({ [LIBRARY_KEY]: blob });
    const lib = makeLib(storage);
    expect(lib.status).toMatchObject({ readOnly: true, loadError: 'NEWER_VERSION' });
    expect(lib.count).toBe(1);
    expect(lib.save(named('A')).error.code).toBe(LIBRARY_ERRORS.READ_ONLY);
    expect(lib.delete('x').error.code).toBe(LIBRARY_ERRORS.READ_ONLY);
    expect(storage.map.get(LIBRARY_KEY)).toBe(blob);
  });
});

describe('Phase 9 editor — track library in two tabs', () => {
  it('tracks saved in both tabs are all kept', () => {
    const data = new Map();
    const libs = [0, 1].map(() => new TrackLibrary({ storage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) } }));
    const names = () => libs[1].list().map((t) => t.name).sort();
    const first = libs[0].save(named('FIRST')).value;
    libs[1].save(named('SECOND'));
    libs[0].rename(first.id, 'RENAMED');
    libs[1].save(named('THIRD'));
    expect(names()).toEqual(['RENAMED', 'SECOND', 'THIRD']);
    libs[1].delete(first.id);
    libs[0].save(named('FOURTH'));
    libs[1].reload();
    expect(names()).toEqual(['FOURTH', 'SECOND', 'THIRD']);
  });
});
