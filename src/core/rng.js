/**
 * CYBERDRIVE 2099 - Deterministic Seeded PRNG (Mulberry32)
 * GEMINI.md §4.3 & §9 Standard:
 * - Reproducible procedural generation for solvable obstacle patterns
 * - Zero hot-path memory allocation
 * - Supports custom alphanumeric run seeds for competitive replay & debugging
 */

class SeededRNG {
  constructor() {
    this.seedString = '2099X';
    this.state = 0x2099cafe;
    this.lockedSeed = null; // If set by user, locks runs to this seed
    this.setSeed('CYBER-2099');
  }

  /**
   * Hash an alphanumeric seed string into a 32-bit unsigned integer
   */
  _hashString(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) || 0x1337beef;
  }

  /**
   * Generate a fresh random 6-character hex/cyber seed or use lockedSeed
   */
  initRunSeed(customSeed = null) {
    if (customSeed && typeof customSeed === 'string' && customSeed.trim().length > 0) {
      this.setSeed(customSeed.trim().toUpperCase());
      return this.seedString;
    }
    if (this.lockedSeed) {
      this.setSeed(this.lockedSeed);
      return this.seedString;
    }
    const chars = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let s = '';
    let t = (Date.now() ^ (performance.now() * 1000)) >>> 0;
    for (let i = 0; i < 6; i++) {
      t = Math.imul(t ^ (t >>> 15), t | 1);
      s += chars[(t >>> 0) % chars.length];
    }
    this.setSeed(s);
    return this.seedString;
  }

  setSeed(seedInput) {
    this.seedString = String(seedInput).toUpperCase();
    this.state = this._hashString(this.seedString);
  }

  setLockedSeed(seedStr) {
    const clean = seedStr ? String(seedStr).trim().toUpperCase() : '';
    this.lockedSeed = clean.length > 0 ? clean : null;
  }

  /**
   * Returns a deterministic float in [0, 1) using Mulberry32
   */
  next() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * Returns a deterministic float in [min, max)
   */
  range(min, max) {
    return min + this.next() * (max - min);
  }

  /**
   * Returns a deterministic integer in [min, max] inclusive
   */
  int(min, max) {
    return Math.floor(min + this.next() * (max - min + 1));
  }

  /**
   * Returns true with probability p (0 to 1)
   */
  chance(p) {
    return this.next() < p;
  }
}

export const seededRng = new SeededRNG();
