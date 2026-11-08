/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Deterministic Seeded PRNG & Procedural Noise Engine
 * Engineered to Top 1% Three.js Standards:
 * - Mulberry32 primary stream + SplitMix32 secondary stream for decoupled visual/gameplay RNG
 * - Deterministic 1D/2D Gradient Value Noise & Fractal Brownian Motion (fBm) for procedural
 *   spline terrain elevation, road surface micro-roughness, and skyline synthesis
 * - Weighted table sampling, Gaussian normal distribution, and Fisher-Yates in-place shuffling
 * - Daily Challenge Seed generator based on UTC calendar date
 * - Zero hot-path heap allocations
 */

export class SeededRNG {
  constructor() {
    this.seedString = '2099X';
    this.state = 0x2099cafe;
    this.cosmeticState = 0x9e3779b9;
    this.lockedSeed = null;
    this._hasSpareGaussian = false;
    this._spareGaussian = 0;
    this.setSeed('CYBER-2099');
  }

  /**
   * FNV-1a 32-bit string hash for deterministic seed initialization.
   * @param {string} str
   * @returns {number}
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
   * Generate a deterministic Daily Challenge seed string from current UTC date.
   * @returns {string} e.g. "DAILY-20261108"
   */
  getDailySeedString() {
    const now = new Date();
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, '0');
    const d = String(now.getUTCDate()).padStart(2, '0');
    return `CYB-${y}${m}${d}`;
  }

  /**
   * Initialize run seed from custom string, locked seed, or high-entropy timestamp.
   * @param {string|null} [customSeed=null]
   * @returns {string} Active seed string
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
    let t = (Date.now() ^ (typeof performance !== 'undefined' ? performance.now() * 1000 : 0)) >>> 0;
    for (let i = 0; i < 6; i++) {
      t = Math.imul(t ^ (t >>> 15), t | 1);
      s += chars[(t >>> 0) % chars.length];
    }
    this.setSeed(s);
    return this.seedString;
  }

  /**
   * Explicitly set the seed string and reset internal PRNG state streams.
   * @param {string} seedInput
   */
  setSeed(seedInput) {
    this.seedString = String(seedInput || 'CYBER-2099').toUpperCase();
    this.state = this._hashString(this.seedString);
    this.cosmeticState = (this.state ^ 0x85ebca6b) >>> 0;
    this._hasSpareGaussian = false;
  }

  /**
   * Lock or unlock a persistent user-specified seed across restarts.
   * @param {string|null} seedStr
   */
  setLockedSeed(seedStr) {
    const clean = seedStr ? String(seedStr).trim().toUpperCase() : '';
    this.lockedSeed = clean.length > 0 ? clean : null;
  }

  /**
   * Primary gameplay PRNG stream using Mulberry32 — returns float in [0, 1).
   * @returns {number}
   */
  next() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * Secondary cosmetic PRNG stream (decoupled so visual particle/weather calls
   * never alter deterministic obstacle/AI pattern generation).
   * @returns {number} Float in [0, 1)
   */
  nextCosmetic() {
    let z = (this.cosmeticState += 0x9e3779b9);
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return ((z ^ (z >>> 16)) >>> 0) / 4294967296;
  }

  /**
   * Returns a deterministic float in [min, max).
   * @param {number} min
   * @param {number} max
   * @returns {number}
   */
  range(min, max) {
    return min + this.next() * (max - min);
  }

  /**
   * Returns a deterministic cosmetic float in [min, max).
   * @param {number} min
   * @param {number} max
   * @returns {number}
   */
  cosmeticRange(min, max) {
    return min + this.nextCosmetic() * (max - min);
  }

  /**
   * Returns a deterministic integer in [min, max] inclusive.
   * @param {number} min
   * @param {number} max
   * @returns {number}
   */
  int(min, max) {
    return Math.floor(min + this.next() * (max - min + 1));
  }

  /**
   * Returns true with probability p in [0, 1].
   * @param {number} p
   * @returns {boolean}
   */
  chance(p) {
    return this.next() < p;
  }

  /**
   * Returns +1 or -1 with equal probability.
   * @returns {number}
   */
  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }

  /**
   * Pick a random element from a non-empty array.
   * @template T
   * @param {Array<T>} arr
   * @returns {T}
   */
  pick(arr) {
    if (!arr || arr.length === 0) return undefined;
    return arr[this.int(0, arr.length - 1)];
  }

  /**
   * Pick an item using an array of non-negative weights (zero allocation).
   * @template T
   * @param {Array<T>} items
   * @param {Array<number>} weights
   * @returns {T}
   */
  weightedPick(items, weights) {
    let total = 0;
    const len = Math.min(items.length, weights.length);
    for (let i = 0; i < len; i++) {
      total += Math.max(0, weights[i]);
    }
    if (total <= 0) return items[0];
    let r = this.next() * total;
    for (let i = 0; i < len; i++) {
      r -= Math.max(0, weights[i]);
      if (r <= 0) return items[i];
    }
    return items[len - 1];
  }

  /**
   * In-place Fisher-Yates shuffle (zero allocation).
   * @template T
   * @param {Array<T>} arr
   * @returns {Array<T>}
   */
  shuffleInPlace(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  /**
   * Box-Muller Gaussian normal random variable with mean and stdDev.
   * @param {number} [mean=0]
   * @param {number} [stdDev=1]
   * @returns {number}
   */
  gaussian(mean = 0, stdDev = 1) {
    if (this._hasSpareGaussian) {
      this._hasSpareGaussian = false;
      return mean + stdDev * this._spareGaussian;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = this.next() * 2 - 1;
      v = this.next() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);

    const mul = Math.sqrt((-2.0 * Math.log(s)) / s);
    this._spareGaussian = v * mul;
    this._hasSpareGaussian = true;
    return mean + stdDev * (u * mul);
  }

  /**
   * Stateless integer coordinate hash in [0, 1) for procedural noise synthesis.
   * @param {number} x
   * @param {number} [y=0]
   * @param {number} [seedOffset=0]
   * @returns {number}
   */
  hashCoords(x, y = 0, seedOffset = 0) {
    let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seedOffset | 0, 1442695041);
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 1274126177) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  /**
   * Smooth 1D Quintic Value Noise in [-1, 1] for continuous spline curves.
   * @param {number} x
   * @param {number} [seedOffset=0]
   * @returns {number}
   */
  noise1D(x, seedOffset = 0) {
    const xi = Math.floor(x);
    const xf = x - xi;
    // Quintic smoothstep: 6t^5 - 15t^4 + 10t^3
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const a = this.hashCoords(xi, 0, seedOffset) * 2 - 1;
    const b = this.hashCoords(xi + 1, 0, seedOffset) * 2 - 1;
    return a + (b - a) * u;
  }

  /**
   * Smooth 2D Bilinear Quintic Value Noise in [-1, 1].
   * @param {number} x
   * @param {number} y
   * @param {number} [seedOffset=0]
   * @returns {number}
   */
  noise2D(x, y, seedOffset = 0) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;

    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);

    const n00 = this.hashCoords(xi, yi, seedOffset) * 2 - 1;
    const n10 = this.hashCoords(xi + 1, yi, seedOffset) * 2 - 1;
    const n01 = this.hashCoords(xi, yi + 1, seedOffset) * 2 - 1;
    const n11 = this.hashCoords(xi + 1, yi + 1, seedOffset) * 2 - 1;

    const nx0 = n00 + (n10 - n00) * u;
    const nx1 = n01 + (n11 - n01) * u;
    return nx0 + (nx1 - nx0) * v;
  }

  /**
   * 1D Fractal Brownian Motion (fBm) multi-octave noise in [-1, 1].
   * @param {number} x
   * @param {number} [octaves=4]
   * @param {number} [lacunarity=2.0]
   * @param {number} [gain=0.5]
   * @param {number} [seedOffset=0]
   * @returns {number}
   */
  fbm1D(x, octaves = 4, lacunarity = 2.0, gain = 0.5, seedOffset = 0) {
    let sum = 0;
    let amp = 1.0;
    let freq = 1.0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.noise1D(x * freq, seedOffset + i * 101);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return norm > 0 ? sum / norm : 0;
  }
}

export const seededRng = new SeededRNG();
