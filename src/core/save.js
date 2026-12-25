/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Versioned Persistence, Loadout & Telemetry Save System
 * GEMINI.md §2 Standard:
 * - Safe try/catch localStorage with fallback in-memory storage
 * - Schema v3: a `career` slice (CareerState.toJSON) plus owned weapons; v1/v2
 *   saves migrate by starting a fresh career that keeps everything already owned
 * - Persists unlocked hypercars, garage parts (wings, rims, liveries), weapon loadouts,
 *   per-circuit best lap times, Grand Prix cup trophies, achievements, and accessibility settings
 */

import { CONFIG, GameModeId, WeaponId } from '../config/constants.js';
import { CareerState } from '../career/careerState.js';
import { nodeIdForShip, nodeIdForWeapon } from '../career/unlockTree.js';
import { repairSaveFields } from './saveRepair.js';

const STORAGE_KEY = 'CYBERDRIVE_2099_SAVE_DATA';
export const CURRENT_VERSION = 3;

/**
 * Content ids that were renamed after release. Saved data that still uses an
 * old id is remapped on load so records, unlocks and loadouts survive.
 * @type {Readonly<Record<string, string>>}
 */
export const LEGACY_ID_MAP = Object.freeze({
  arasaka_orbital: 'helios_orbital',
  arasaka_corp: 'helios_redline',
  twin_fin_lemans: 'twin_fin_endurance'
});

/**
 * @param {unknown} id
 * @returns {unknown}
 */
function remapLegacyId(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_ID_MAP, id)
    ? LEGACY_ID_MAP[id]
    : id;
}

/**
 * Remap legacy ids in-place on a freshly parsed save object (never on live state).
 * @param {any} parsed
 * @returns {any}
 */
export function remapLegacySaveIds(parsed) {
  if (!parsed || typeof parsed !== 'object') return parsed;
  for (const key of ['unlockedLiveries', 'unlockedShips', 'unlockedWings', 'unlockedRims']) {
    if (Array.isArray(parsed[key])) parsed[key] = parsed[key].map(remapLegacyId);
  }
  if (parsed.loadout && typeof parsed.loadout === 'object') {
    for (const k of Object.keys(parsed.loadout)) parsed.loadout[k] = remapLegacyId(parsed.loadout[k]);
  }
  for (const key of ['circuitRecords', 'cupTrophies']) {
    const table = parsed[key];
    if (!table || typeof table !== 'object') continue;
    for (const oldId of Object.keys(LEGACY_ID_MAP)) {
      if (Object.prototype.hasOwnProperty.call(table, oldId)) {
        const newId = LEGACY_ID_MAP[oldId];
        if (!Object.prototype.hasOwnProperty.call(table, newId)) table[newId] = table[oldId];
        delete table[oldId];
      }
    }
  }
  return parsed;
}

export const DEFAULT_SAVE = {
  version: CURRENT_VERSION,
  highScore: 0,
  maxSector: 1,
  totalDistance: 0,
  totalFlightTime: 0,
  totalRacesRun: 0,
  totalGrandPrixWins: 0,
  totalBossesDefeated: 0,
  totalBarrelRolls: 0,
  credits: 500,

  // Fleet & Garage Customizer State
  unlockedShips: [0, 1, 2],
  selectedShip: 0,
  engineColor: '#00ffff',
  selectedGameMode: GameModeId.GRAND_PRIX,
  selectedCircuit: 0,
  selectedCup: 'neon_cup',

  unlockedWings: ['stock_gt'],
  unlockedRims: ['cyber_spoke'],
  unlockedLiveries: ['factory'],
  unlockedWeapons: [WeaponId.PLASMA_CANNONS, WeaponId.SWARM_MISSILES],

  loadout: {
    wingId: 'stock_gt',
    rimId: 'cyber_spoke',
    liveryId: 'factory',
    primaryWeapon: WeaponId.PLASMA_CANNONS,
    secondaryWeapon: WeaponId.SWARM_MISSILES
  },

  // Tech Lab Upgrade Levels (1..5)
  upgrades: {
    cannons: 1,
    shields: 1,
    magnet: 0,
    overdrive: 1
  },

  // Per-Circuit Records & Championship Trophies
  circuitRecords: {},
  cupTrophies: {},
  achievements: {},

  // Audio, Graphics, Camera & Accessibility Settings
  settings: {
    volMaster: 85,
    volMusic: 80,
    volSfx: 90,
    volVoice: 85,
    qualityTier: 'high',
    bloomEnabled: true,
    particlesEnabled: true,
    weatherEnabled: true,
    shakeIntensity: 80,
    baseFov: 66,
    steadyCamera: true,
    autoJump: true,
    dodgeLearned: false,
    colorblindMode: 'none',
    cameraMode: 'CHASE_DYNAMIC',
    hudScale: 100,
    keybinds: null
  },

  // Career (CareerState.toJSON()); filled in on load, null only in DEFAULT_SAVE.
  career: null
};

/**
 * A fresh career seed (A-Z0-9, so it passes CareerState seed validation).
 * @returns {string}
 */
export function createCareerSeed() {
  let t = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
  let s = '';
  for (let i = 0; i < 8; i++) {
    t = Math.imul(t ^ (t >>> 15), t | 1) >>> 0;
    s += '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'[t % 34];
  }
  return `C-${s}`;
}

export class SaveSystem {
  constructor() {
    /** @type {CareerState|null} live career, kept in step with data.career */
    this.career = null;
    this._migrated = false;
    this.data = this._load();
    this._initCareer();
    if (this._migrated) this.save();
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === STORAGE_KEY && e.newValue) this._adoptOtherTab(e.newValue);
      });
    }
  }

  /**
   * The game runs in another tab as well and has just saved. Go on from that save: the next
   * save() here writes everything, and would undo what was earned there. The car of this tab
   * stays, because a race may be under way in it.
   * @param {string} text
   */
  _adoptOtherTab(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    if (parsed?.version !== CURRENT_VERSION || !parsed.career) return;
    const { loadout, selectedShip, engineColor } = this.data;
    this.data = { ...this._mergeWithDefaults(parsed), loadout, selectedShip, engineColor };
    this._initCareer();
  }

  _cloneDefaults() {
    return JSON.parse(JSON.stringify(DEFAULT_SAVE));
  }

  _load() {
    let raw = null;
    try {
      if (typeof localStorage === 'undefined') {
        return this._cloneDefaults();
      }
      raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return this._cloneDefaults();

      const parsed = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) {
        throw new TypeError('save is not an object');
      }

      if (parsed.version !== CURRENT_VERSION) {
        return this._migrate(parsed);
      }

      return this._mergeWithDefaults(parsed);
    } catch (e) {
      console.warn('[SaveSystem] Storage unavailable or corrupted, using in-memory defaults:', e);
      if (raw) this._keepUnreadable(raw);
      return this._cloneDefaults();
    }
  }

  /**
   * The next save() overwrites the stored text: keep a copy, so a player's progress can still
   * be recovered by hand.
   * @param {string} raw
   */
  _keepUnreadable(raw) {
    try {
      localStorage.setItem(`${STORAGE_KEY}.corrupt`, raw);
    } catch {
      // storage full or blocked: nothing more can be done
    }
  }

  _mergeWithDefaults(parsed) {
    remapLegacySaveIds(parsed);
    const base = this._cloneDefaults();
    const merged = {
      ...base,
      ...parsed,
      unlockedShips: Array.isArray(parsed.unlockedShips) && parsed.unlockedShips.length > 0
        ? Array.from(new Set([...base.unlockedShips, ...parsed.unlockedShips]))
        : base.unlockedShips,
      unlockedWings: Array.isArray(parsed.unlockedWings)
        ? Array.from(new Set([...base.unlockedWings, ...parsed.unlockedWings]))
        : base.unlockedWings,
      unlockedRims: Array.isArray(parsed.unlockedRims)
        ? Array.from(new Set([...base.unlockedRims, ...parsed.unlockedRims]))
        : base.unlockedRims,
      unlockedLiveries: Array.isArray(parsed.unlockedLiveries)
        ? Array.from(new Set([...base.unlockedLiveries, ...parsed.unlockedLiveries]))
        : base.unlockedLiveries,
      unlockedWeapons: Array.isArray(parsed.unlockedWeapons)
        ? Array.from(new Set([...base.unlockedWeapons, ...parsed.unlockedWeapons]))
        : base.unlockedWeapons,
      loadout: {
        ...base.loadout,
        ...(parsed.loadout || {})
      },
      upgrades: {
        ...base.upgrades,
        ...(parsed.upgrades || {})
      },
      circuitRecords: {
        ...base.circuitRecords,
        ...(parsed.circuitRecords || {})
      },
      cupTrophies: {
        ...base.cupTrophies,
        ...(parsed.cupTrophies || {})
      },
      achievements: {
        ...base.achievements,
        ...(parsed.achievements || {})
      },
      settings: {
        ...base.settings,
        ...(parsed.settings || {})
      }
    };
    repairSaveFields(merged, base);
    merged.version = CURRENT_VERSION;
    return merged;
  }

  /**
   * v1/v2 -> v3: merge with defaults with no career slice, so _initCareer
   * starts a fresh career that keeps everything the player already owns.
   * The migrated save is written back once the career is attached.
   */
  _migrate(oldData) {
    const merged = this._mergeWithDefaults(oldData);
    // Only pre-career saves start over; a newer save keeps (and repairs) its career.
    if (!(typeof oldData.version === 'number' && oldData.version >= 3)) merged.career = null;
    this._migrated = true;
    return merged;
  }

  /**
   * Attach the live career and union unlocks both ways: owned items stay
   * owned (and count as unlocked in the career); career unlocks are added
   * to the owned lists.
   * @param {number} [now]
   */
  _initCareer(now = Date.now()) {
    const d = this.data;
    d.unlockedShips = (Array.isArray(d.unlockedShips) ? d.unlockedShips : [])
      .filter((id) => CONFIG.SHIPS.some((ship) => ship.id === id));
    d.unlockedWeapons = (Array.isArray(d.unlockedWeapons) ? d.unlockedWeapons : [])
      .filter((id) => nodeIdForWeapon(id) !== null);
    const owned = [
      ...d.unlockedShips.map(nodeIdForShip),
      ...d.unlockedWeapons.map(nodeIdForWeapon)
    ].filter((id) => id !== null);

    if (d.career && typeof d.career === 'object' && !Array.isArray(d.career)) {
      this.career = CareerState.fromJSON(d.career, now, { owned });
      if (this.career.repairs.length > 0) {
        console.warn('[SaveSystem] Career data repaired:', this.career.repairs);
      }
    } else {
      if (d.career != null) console.warn('[SaveSystem] Career data unreadable, starting a new career.');
      this.career = new CareerState(createCareerSeed());
      this.career.grantOwned(owned);
    }
    this._syncOwnedFromCareer();
  }

  /** Copy career unlocks into the owned lists and serialise the career. */
  _syncOwnedFromCareer() {
    const d = this.data;
    const career = /** @type {CareerState} */ (this.career);
    d.unlockedShips = Array.from(new Set([...d.unlockedShips, ...career.unlockedShipIds()])).sort((a, b) => a - b);
    d.unlockedWeapons = Array.from(new Set([...d.unlockedWeapons, ...career.unlockedWeaponIds()]));
    d.career = career.toJSON();
  }

  // ------------------------------------------------------------------ career

  /** @returns {CareerState} the live career */
  getCareer() {
    return /** @type {CareerState} */ (this.career);
  }

  /**
   * Store a career (after any mutation) and persist.
   * @param {CareerState} careerState
   */
  commitCareer(careerState) {
    if (!(careerState instanceof CareerState)) {
      throw new TypeError('[SaveSystem] commitCareer expects a CareerState');
    }
    this.career = careerState;
    this._syncOwnedFromCareer();
    this.save();
  }

  /**
   * Run a finished race through the career, pay the credits it earned and persist.
   * @param {unknown} raceResult  RaceResult (see careerState.js)
   * @param {number} [now]
   * @returns {import('../career/careerState.js').RaceSummary}
   */
  applyCareerRace(raceResult, now = Date.now()) {
    const career = this.getCareer();
    const summary = career.applyRaceResult(raceResult, now);
    this.data.credits = Math.max(0, (this.data.credits || 0) + Math.floor(summary.creditsEarned));
    this.data.totalRacesRun = (this.data.totalRacesRun || 0) + 1;
    this.commitCareer(career);
    return summary;
  }

  /**
   * Store a licence test result and persist.
   * @param {import('../career/licenceTests.js').LicenceEvaluation} evaluation
   */
  recordLicenceResult(evaluation) {
    const career = this.getCareer();
    const res = career.recordLicenceResult(evaluation);
    if (res.improved) this.commitCareer(career);
    return res;
  }

  /**
   * Why an unlock-tree node cannot be bought with the current wallet ([] = it can).
   * @param {string} nodeId
   */
  whyLocked(nodeId) {
    return this.getCareer().whyLocked(nodeId, this.data.credits || 0);
  }

  /**
   * Buy an unlock-tree node (car, weapon, circuit): checks whyLocked first,
   * charges the price and records ownership.
   * @param {string} nodeId
   * @returns {{ ok: boolean, cost: number, reasons: Array<{ code: string, message: string }> }}
   */
  purchaseUnlock(nodeId) {
    const career = this.getCareer();
    const res = career.unlock(nodeId, this.data.credits || 0);
    if (!res.ok) return res;
    this.data.credits = Math.max(0, (this.data.credits || 0) - res.cost);
    this.commitCareer(career);
    return res;
  }

  /**
   * Garage purchase of a hypercar, gated by the career unlock tree.
   * @param {number} shipIndex
   */
  purchaseShip(shipIndex) {
    const nodeId = nodeIdForShip(shipIndex);
    if (nodeId === null) return { ok: false, cost: 0, reasons: [{ code: 'UNKNOWN', message: `unknown ship ${shipIndex}` }] };
    if (this.isShipUnlocked(shipIndex)) return { ok: true, cost: 0, reasons: [] };
    return this.purchaseUnlock(nodeId);
  }

  /** @param {string} weaponId */
  isWeaponUnlocked(weaponId) {
    return (this.data.unlockedWeapons || []).indexOf(weaponId) !== -1;
  }

  save() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
      }
    } catch (e) {
      console.warn('[SaveSystem] Unable to write to localStorage:', e);
    }
  }

  resetAll() {
    this.data = this._cloneDefaults();
    this._initCareer();
    this.save();
  }

  get(key) {
    return this.data[key];
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
  }

  getSetting(key) {
    return this.data.settings[key];
  }

  setSetting(key, value) {
    this.data.settings[key] = value;
    this.save();
  }

  getLoadout() {
    return this.data.loadout;
  }

  setLoadout(loadout) {
    this.data.loadout = { ...this.data.loadout, ...loadout };
    this.save();
  }

  setLoadoutPart(slotKey, value) {
    if (!this.data.loadout) {
      this.data.loadout = { ...DEFAULT_SAVE.loadout };
    }
    this.data.loadout[slotKey] = value;
    this.save();
  }

  isShipUnlocked(shipIndex) {
    return this.data.unlockedShips.indexOf(shipIndex) !== -1;
  }

  /**
   * Legacy ungated ownership grant (prefer purchaseShip, which checks the
   * career unlock tree). Keeps the career's unlock list in step.
   */
  unlockShip(shipIndex, cost = 0) {
    if (this.isShipUnlocked(shipIndex)) return true;
    if (this.data.credits < cost) return false;
    this.data.credits -= cost;
    this.data.unlockedShips.push(shipIndex);
    const nodeId = nodeIdForShip(shipIndex);
    if (this.career && nodeId) {
      this.career.grantOwned([nodeId]);
      this.data.career = this.career.toJSON();
    }
    this.save();
    return true;
  }

  isPartUnlocked(category, partId) {
    const listKey = (category === 'wing' || category === 'wings') ? 'unlockedWings'
      : ((category === 'rim' || category === 'rims') ? 'unlockedRims' : 'unlockedLiveries');
    const arr = this.data[listKey] || [];
    return arr.indexOf(partId) !== -1;
  }

  unlockPart(category, partId, cost = 0) {
    if (this.isPartUnlocked(category, partId)) return true;
    if (this.data.credits < cost) return false;
    const listKey = (category === 'wing' || category === 'wings') ? 'unlockedWings'
      : ((category === 'rim' || category === 'rims') ? 'unlockedRims' : 'unlockedLiveries');
    this.data.credits -= cost;
    if (!this.data[listKey]) this.data[listKey] = [];
    this.data[listKey].push(partId);
    this.save();
    return true;
  }

  getUpgradeLevel(id) {
    return this.data.upgrades[id] ?? 1;
  }

  purchaseUpgrade(id, cost) {
    if (this.data.credits >= cost) {
      this.data.credits -= cost;
      this.data.upgrades[id] = (this.data.upgrades[id] || 0) + 1;
      this.save();
      return true;
    }
    return false;
  }

  addCredits(amount) {
    this.data.credits = Math.max(0, (this.data.credits || 0) + Math.floor(amount));
    this.save();
    return this.data.credits;
  }

  isAchievementUnlocked(id) {
    return !!(this.data.achievements && this.data.achievements[id]);
  }

  unlockAchievement(id, reward = 0) {
    if (!this.data.achievements) this.data.achievements = {};
    if (this.data.achievements[id]) return false;
    this.data.achievements[id] = true;
    this.data.credits = (this.data.credits || 0) + Math.floor(reward);
    this.save();
    return true;
  }

  recordCircuitLapTime(circuitId, lapSeconds) {
    if (!Number.isFinite(lapSeconds) || lapSeconds <= 0) return false;
    const prev = this.data.circuitRecords[circuitId];
    if (!prev || lapSeconds < prev) {
      this.data.circuitRecords[circuitId] = Number(lapSeconds.toFixed(3));
      this.save();
      return true;
    }
    return false;
  }

  getCircuitBestLap(circuitId) {
    return this.data.circuitRecords[circuitId] || null;
  }

  recordCupTrophy(cupId, position, reward = 0) {
    const prevBest = this.data.cupTrophies[cupId] || 99;
    if (position < prevBest) {
      this.data.cupTrophies[cupId] = position;
    }
    if (position === 1) {
      this.data.totalGrandPrixWins = (this.data.totalGrandPrixWins || 0) + 1;
    }
    this.data.credits = (this.data.credits || 0) + Math.floor(reward);
    this.save();
  }

  /**
   * @param {number} score
   * @param {number} distance
   * @param {number} sectorReached
   * @param {number} timeSeconds
   * @param {object|null} [extraStats]
   * @param {number} [credits] credits earned (systems/runRewards.js); defaults to the legacy score / 50
   * @param {boolean} [scoreCounts] false for lap races, which are ranked by time and not by score
   * @returns {boolean} whether the score is the new best score
   */
  recordRunResult(score, distance, sectorReached, timeSeconds, extraStats = null, credits = undefined, scoreCounts = true) {
    let newRecord = false;
    if (scoreCounts && score > this.data.highScore) {
      this.data.highScore = Math.floor(score);
      newRecord = true;
    }
    if (sectorReached > this.data.maxSector) {
      this.data.maxSector = sectorReached;
    }
    this.data.totalDistance += Number(distance) || 0;
    this.data.totalFlightTime += Number(timeSeconds) || 0;
    this.data.totalRacesRun = (this.data.totalRacesRun || 0) + 1;
    this.data.credits += Math.max(0, Math.floor(credits ?? score / 50));

    if (extraStats) {
      if (extraStats.barrelRolls) {
        this.data.totalBarrelRolls = (this.data.totalBarrelRolls || 0) + extraStats.barrelRolls;
      }
      if (extraStats.bossesDefeated) {
        this.data.totalBossesDefeated = (this.data.totalBossesDefeated || 0) + extraStats.bossesDefeated;
      }
      if (extraStats.racePosition === 1) {
        this.data.totalGrandPrixWins = (this.data.totalGrandPrixWins || 0) + 1;
      }
    }

    this.save();
    return newRecord;
  }
}

export const saveSystem = new SaveSystem();
