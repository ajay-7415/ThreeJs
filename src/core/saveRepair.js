// @ts-check
/**
 * CYBERDRIVE 2099 — Repair of stored save fields.
 *
 * localStorage is outside our control (hand edits, extensions, half-written saves, older
 * builds). Several modules read the save while they load, so one bad field, such as a car
 * index that does not exist, used to stop the game from starting at all. Every field gets a
 * usable value here; good values are never changed.
 */

import { CONFIG } from '../config/constants.js';

/** Allowed range per numeric setting (the settings menu's sliders). @type {Record<string, [number, number]>} */
const SETTING_RANGES = {
  volMaster: [0, 100],
  volMusic: [0, 100],
  volSfx: [0, 100],
  volVoice: [0, 100],
  shakeIntensity: [0, 100],
  baseFov: [60, 85]
};

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

/**
 * Numbers saved as text ("500") keep their value instead of being reset.
 * @param {unknown} v
 * @param {number} fallback
 * @param {number} [lo]
 * @param {number} [hi]
 */
function toNumber(v, fallback, lo = 0, hi = Number.MAX_SAFE_INTEGER) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

/**
 * @param {unknown} v
 * @param {number} length
 */
function toIndex(v, length) {
  return Number.isInteger(v) && /** @type {number} */ (v) >= 0 && /** @type {number} */ (v) < length ? /** @type {number} */ (v) : 0;
}

/**
 * Keep only positive numbers (lap records, trophy positions).
 * @param {Record<string, unknown>} table
 */
function positiveNumbers(table) {
  return Object.fromEntries(Object.entries(table).filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v > 0));
}

/**
 * Repair a save in place after it was merged with the defaults. The career slice and the
 * unlock lists have their own repair (CareerState.fromJSON, SaveSystem._initCareer).
 * @param {Record<string, any>} save
 * @param {Record<string, any>} defaults
 */
export function repairSaveFields(save, defaults) {
  for (const [key, def] of Object.entries(defaults)) {
    if (typeof def === 'number') save[key] = toNumber(save[key], def);
    else if (typeof def === 'string' && typeof save[key] !== 'string') save[key] = def;
  }
  save.selectedShip = toIndex(save.selectedShip, CONFIG.SHIPS.length);
  if (!HEX_COLOR_RE.test(save.engineColor)) save.engineColor = defaults.engineColor;

  const { loadout, settings, upgrades } = save;
  for (const [key, def] of Object.entries(defaults.loadout)) {
    if (typeof loadout[key] !== 'string') loadout[key] = def;
  }
  if ('shipIndex' in loadout) loadout.shipIndex = toIndex(loadout.shipIndex, CONFIG.SHIPS.length);
  if ('neonColor' in loadout && !HEX_COLOR_RE.test(loadout.neonColor)) delete loadout.neonColor;

  for (const [key, def] of Object.entries(defaults.upgrades)) {
    const max = /** @type {any} */ (CONFIG.UPGRADES)[key].maxLevel;
    upgrades[key] = Math.floor(toNumber(upgrades[key], def, def, max));
  }

  for (const [key, def] of Object.entries(defaults.settings)) {
    if (typeof def === 'number') settings[key] = toNumber(settings[key], def, ...(SETTING_RANGES[key] || []));
    else if (def !== null && typeof settings[key] !== typeof def) settings[key] = def;
  }
  if (settings.keybinds !== null) {
    const valid = typeof settings.keybinds === 'object' && Object.values(settings.keybinds).every((c) => typeof c === 'string' && c !== '');
    if (!valid) settings.keybinds = null;
  }

  save.circuitRecords = positiveNumbers(save.circuitRecords);
  save.cupTrophies = positiveNumbers(save.cupTrophies);
  return save;
}
