/**
 * CYBERDRIVE 2099 - Secure Versioned Persistence System
 * GEMINI.md §2 Standard: Safe try/catch localStorage, version migration, and data validation.
 */

const STORAGE_KEY = 'CYBERDRIVE_2099_SAVE_DATA';
const CURRENT_VERSION = 1;

const DEFAULT_SAVE = {
  version: CURRENT_VERSION,
  highScore: 0,
  maxSector: 1,
  totalDistance: 0,
  totalFlightTime: 0,
  credits: 0,
  unlockedShips: [0],
  selectedShip: 0,
  engineColor: '#00ffff',
  upgrades: {
    cannons: 1,
    shields: 1,
    magnet: 0,
    overdrive: 1,
  },
  achievements: {},
  settings: {
    volMaster: 85,
    volMusic: 80,
    volSfx: 90,
    qualityTier: 'high',
    bloomEnabled: true,
    particlesEnabled: true,
    shakeIntensity: 80,
    baseFov: 66,
    reducedMotion: false,
    colorblindMode: 'none'
  }
};

class SaveSystem {
  constructor() {
    this.data = this._load();
  }

  _load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SAVE };

      const parsed = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) {
        return { ...DEFAULT_SAVE };
      }

      // Version check and migration if needed
      if (parsed.version !== CURRENT_VERSION) {
        return this._migrate(parsed);
      }

      // Safe merge with defaults to ensure all fields exist
      return {
        ...DEFAULT_SAVE,
        ...parsed,
        upgrades: {
          ...DEFAULT_SAVE.upgrades,
          ...(parsed.upgrades || {})
        },
        achievements: {
          ...DEFAULT_SAVE.achievements,
          ...(parsed.achievements || {})
        },
        settings: {
          ...DEFAULT_SAVE.settings,
          ...(parsed.settings || {})
        }
      };
    } catch (e) {
      console.warn('[SaveSystem] Storage unavailable or corrupted, using in-memory defaults:', e);
      return { ...DEFAULT_SAVE };
    }
  }

  _migrate(oldData) {
    // Migration logic for future updates
    const migrated = { ...DEFAULT_SAVE, ...oldData, version: CURRENT_VERSION };
    this.save();
    return migrated;
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch (e) {
      console.warn('[SaveSystem] Unable to write to localStorage:', e);
    }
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
    this.data.credits = (this.data.credits || 0) + Math.floor(amount);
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

  recordRunResult(score, distance, sectorReached, timeSeconds) {
    let newRecord = false;
    if (score > this.data.highScore) {
      this.data.highScore = Math.floor(score);
      newRecord = true;
    }
    if (sectorReached > this.data.maxSector) {
      this.data.maxSector = sectorReached;
    }
    this.data.totalDistance += distance;
    this.data.totalFlightTime += timeSeconds;
    this.data.credits += Math.floor(score / 50);

    this.save();
    return newRecord;
  }
}

export const saveSystem = new SaveSystem();
