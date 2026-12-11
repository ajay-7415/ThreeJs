/**
 * Phase 8 (Expansion Phase 1b) — Save v3: career slice, v2 -> v3 migration,
 * unlock union and garbage career data.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SaveSystem, CURRENT_VERSION, DEFAULT_SAVE, createCareerSeed } from '../src/core/save.js';
import { CareerState } from '../src/career/careerState.js';
import { WeaponId } from '../src/config/constants.js';

const KEY = 'CYBERDRIVE_2099_SAVE_DATA';
const NOW = Date.UTC(2026, 11, 10, 12);

/** Minimal in-memory Storage. */
class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

let storage;
beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const stored = () => JSON.parse(storage.getItem(KEY));

/** Result for the career's current event. */
function resultFor(career, position, extra = {}) {
  const ev = career.currentEvent;
  return { eventId: ev.id, circuitId: ev.circuitId, modeId: ev.modeId, position, ...extra };
}

describe('Save v3 defaults', () => {
  it('starts a new career when nothing is stored', () => {
    const save = new SaveSystem();
    expect(CURRENT_VERSION).toBe(3);
    expect(save.data.version).toBe(3);
    expect(save.getCareer()).toBeInstanceOf(CareerState);
    expect(save.getCareer().currentEvent.id).toBe('rookie-1');
    expect(save.data.unlockedWeapons).toEqual(DEFAULT_SAVE.unlockedWeapons);
    expect(save.data.career).toEqual(save.getCareer().toJSON());
    expect(DEFAULT_SAVE.career).toBe(null);
  });

  it('creates valid, varied career seeds', () => {
    const seeds = new Set(Array.from({ length: 20 }, () => createCareerSeed()));
    for (const seed of seeds) expect(new CareerState(seed).seed).toBe(seed);
    expect(seeds.size).toBeGreaterThan(1);
  });
});

describe('v2 -> v3 migration', () => {
  const v2 = {
    version: 2,
    credits: 1234,
    highScore: 9000,
    unlockedShips: [0, 1, 2, 5],
    unlockedLiveries: ['factory', 'arasaka_corp'],
    loadout: { wingId: 'stock_gt', primaryWeapon: WeaponId.HYPER_RAILGUN, secondaryWeapon: WeaponId.SWARM_MISSILES },
    circuitRecords: { arasaka_orbital: 61.2 },
    settings: { volMaster: 40 }
  };

  it('keeps v2 data, remaps legacy ids and starts a fresh career with owned items', () => {
    storage.setItem(KEY, JSON.stringify(v2));
    const save = new SaveSystem();
    expect(save.data).toMatchObject({ version: 3, credits: 1234, highScore: 9000 });
    expect(save.data.unlockedLiveries).toContain('helios_redline');
    expect(save.data.circuitRecords).toEqual({ helios_orbital: 61.2 });
    expect(save.data.settings.volMaster).toBe(40);

    const career = save.getCareer();
    expect(career.eventIndex).toBe(0);
    expect(career.leagueIndex).toBe(0);
    // Spectre (ship 5) was bought before careers existed: it stays owned.
    expect(career.unlocks).toContain('car:spectre_phantom');
    expect(save.data.unlockedShips).toEqual([0, 1, 2, 5]);

    // The migrated save is written back as v3 with the career.
    const written = stored();
    expect(written.version).toBe(3);
    expect(written.career.seed).toBe(career.seed);
  });

  it('migrates v1 saves too and loads the written v3 save unchanged', () => {
    storage.setItem(KEY, JSON.stringify({ version: 1, credits: 50 }));
    const first = new SaveSystem();
    const again = new SaveSystem();
    expect(again.data.credits).toBe(50);
    expect(again.getCareer().toJSON()).toEqual(first.getCareer().toJSON());
    expect(again.getCareer().repairs).toEqual([]);
  });
});

describe('Garbage career data', () => {
  const garbage = ['career', 42, true, [], [1, 2, 3], { leagueIndex: 'x', unlocks: 'everything', grudges: [] }, { seed: '💥', seasonResults: {} }];

  for (const career of garbage) {
    it(`recovers from career = ${JSON.stringify(career)}`, () => {
      storage.setItem(KEY, JSON.stringify({ ...DEFAULT_SAVE, version: 3, credits: 77, career }));
      const save = new SaveSystem();
      expect(save.data.credits).toBe(77);
      const c = save.getCareer();
      expect(c).toBeInstanceOf(CareerState);
      expect(c.currentEvent.id).toBe('rookie-1');
      expect(() => save.applyCareerRace(resultFor(c, 1), NOW)).not.toThrow();
    });
  }

  it('survives unparseable JSON and a null career', () => {
    storage.setItem(KEY, '{not json');
    expect(new SaveSystem().getCareer()).toBeInstanceOf(CareerState);
    storage.setItem(KEY, JSON.stringify({ ...DEFAULT_SAVE, version: 3, career: null }));
    expect(new SaveSystem().getCareer()).toBeInstanceOf(CareerState);
  });

  it('keeps a career from a newer save version instead of wiping it', () => {
    const career = new CareerState('KEEP');
    career.applyRaceResult(resultFor(career, 1), NOW);
    storage.setItem(KEY, JSON.stringify({ ...DEFAULT_SAVE, version: 4, career: career.toJSON() }));
    expect(new SaveSystem().getCareer().eventIndex).toBe(1);
  });
});

describe('Unlock union', () => {
  it('adds career unlocks to the owned lists', () => {
    const career = new CareerState('UNION');
    // Win the rookie series to reach league 1, then buy the railgun in the career.
    while (career.leagueIndex === 0) career.applyRaceResult(resultFor(career, 1), NOW);
    expect(career.unlock('weapon:hyper_railgun', 5000).ok).toBe(true);
    storage.setItem(KEY, JSON.stringify({ ...DEFAULT_SAVE, version: 3, career: career.toJSON() }));
    const save = new SaveSystem();
    expect(save.data.unlockedWeapons).toContain(WeaponId.HYPER_RAILGUN);
    expect(save.isWeaponUnlocked(WeaponId.HYPER_RAILGUN)).toBe(true);
  });

  it('drops junk from the owned lists', () => {
    storage.setItem(KEY, JSON.stringify({ ...DEFAULT_SAVE, version: 3, unlockedShips: [0, 'x', 99, 4], unlockedWeapons: ['LASER_SWORD'] }));
    const save = new SaveSystem();
    expect(save.data.unlockedShips).toEqual([0, 1, 2, 4]);
    expect(save.data.unlockedWeapons).toEqual(DEFAULT_SAVE.unlockedWeapons);
    expect(save.getCareer().unlocks).toContain('car:kitsune_driftr');
  });
});

describe('Career accessors', () => {
  it('applies a race, pays credits and persists', () => {
    const save = new SaveSystem();
    const before = save.data.credits;
    const summary = save.applyCareerRace(resultFor(save.getCareer(), 1), NOW);
    expect(summary.countedAsEvent).toBe(true);
    expect(save.data.credits).toBe(before + summary.creditsEarned);
    expect(stored().career.eventIndex).toBe(1);
    expect(new SaveSystem().getCareer().eventIndex).toBe(1);
  });

  it('gates garage purchases through the unlock tree', () => {
    const save = new SaveSystem();
    save.data.credits = 5000;
    const blocked = save.purchaseShip(3);
    expect(blocked.ok).toBe(false);
    expect(blocked.reasons.map((r) => r.code)).toEqual(['LEAGUE']);
    expect(save.isShipUnlocked(3)).toBe(false);

    const career = save.getCareer();
    while (career.leagueIndex === 0) career.applyRaceResult(resultFor(career, 1), NOW);
    save.commitCareer(career);
    expect(save.whyLocked('car:valkyrie_zero')).toEqual([]);
    expect(save.purchaseShip(3)).toMatchObject({ ok: true, cost: 600 });
    expect(save.data.credits).toBe(4400);
    expect(save.isShipUnlocked(3)).toBe(true);
    expect(save.purchaseShip(3)).toMatchObject({ ok: true, cost: 0 });
    expect(save.purchaseShip(42).ok).toBe(false);
  });

  it('records licences and rejects non-careers', () => {
    const save = new SaveSystem();
    expect(save.recordLicenceResult({ testId: 'steer', passed: true, medal: 'gold' }).improved).toBe(true);
    expect(stored().career.licences).toEqual({ steer: 'gold' });
    expect(() => save.commitCareer({})).toThrow(TypeError);
  });

  it('keeps the legacy unlockShip in step with the career', () => {
    const save = new SaveSystem();
    save.addCredits(2000);
    expect(save.unlockShip(3, 600)).toBe(true);
    expect(save.getCareer().unlocks).toContain('car:valkyrie_zero');
    expect(stored().career.unlocks).toContain('car:valkyrie_zero');
  });

  it('resets to a new career', () => {
    const save = new SaveSystem();
    save.applyCareerRace(resultFor(save.getCareer(), 1), NOW);
    save.resetAll();
    expect(save.getCareer().eventIndex).toBe(0);
    expect(stored().career.eventIndex).toBe(0);
  });
});
