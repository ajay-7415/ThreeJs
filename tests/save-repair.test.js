// @vitest-environment jsdom
/**
 * A damaged save must never stop the game from starting, and never cost the player progress
 * that is still readable.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SaveSystem, DEFAULT_SAVE } from '../src/core/save.js';
import { CONFIG } from '../src/config/constants.js';

const KEY = 'CYBERDRIVE_2099_SAVE_DATA';
const load = (over) => {
  localStorage.setItem(KEY, typeof over === 'string' ? over : JSON.stringify({ ...DEFAULT_SAVE, ...over }));
  return new SaveSystem();
};

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('damaged saves', () => {
  it('a car that does not exist falls back to the first car', () => {
    for (const bad of [99, -1, 1.5, 'x', null]) {
      const s = load({ selectedShip: bad, loadout: { ...DEFAULT_SAVE.loadout, shipIndex: bad } });
      expect(CONFIG.SHIPS[s.getLoadout().shipIndex], String(bad)).toBeDefined();
      expect(CONFIG.SHIPS[s.get('selectedShip')], String(bad)).toBeDefined();
    }
  });

  it('numbers stay numbers: text credits keep their value and still add up', () => {
    const s = load({ credits: '750', totalDistance: null, highScore: 'NaN' });
    expect(s.addCredits(50)).toBe(800);
    expect(s.get('totalDistance')).toBe(0);
    expect(s.get('highScore')).toBe(0);
  });

  it('settings are typed and within the menu sliders', () => {
    const { settings } = load({ settings: { volMaster: 'loud', volMusic: 900, baseFov: 1, bloomEnabled: 'yes', keybinds: { boost: 7 } } }).data;
    expect(settings).toMatchObject({ volMaster: 85, volMusic: 100, baseFov: 60, bloomEnabled: true, keybinds: null, volSfx: 90 });
  });

  it('upgrades, colours and records are usable', () => {
    const s = load({ upgrades: { shields: 40, cannons: 'x' }, engineColor: 'url(x)', circuitRecords: { a: 41.2, b: 'fast', c: -1 }, cupTrophies: 'gold' });
    expect(s.data.upgrades).toEqual({ cannons: 1, shields: CONFIG.UPGRADES.shields.maxLevel, magnet: 0, overdrive: 1 });
    expect(s.get('engineColor')).toBe(DEFAULT_SAVE.engineColor);
    expect(s.data.circuitRecords).toEqual({ a: 41.2 });
    expect(s.data.cupTrophies).toEqual({});
  });

  it('a healthy save is loaded unchanged', () => {
    const first = load({ credits: 1234, selectedShip: 2, engineColor: '#ff007f', loadout: { ...DEFAULT_SAVE.loadout, shipIndex: 2, neonColor: '#FF007F' }, upgrades: { cannons: 2, shields: 5, magnet: 3, overdrive: 5 }, circuitRecords: { neo_tokyo: 38.4 } });
    first.setSetting('keybinds', { boost: 'KeyN' });
    const before = JSON.parse(localStorage.getItem(KEY));
    expect(new SaveSystem().data).toEqual(before);
    expect(before).toMatchObject({ credits: 1234, upgrades: { overdrive: 5 }, circuitRecords: { neo_tokyo: 38.4 } });
  });

  it('keeps a copy of text it cannot read before overwriting it', () => {
    for (const raw of ['{"credits": 90210, ', '"text"']) {
      load(raw).save();
      expect(localStorage.getItem(`${KEY}.corrupt`)).toBe(raw);
      expect(JSON.parse(localStorage.getItem(KEY)).credits).toBe(DEFAULT_SAVE.credits);
    }
  });
});
