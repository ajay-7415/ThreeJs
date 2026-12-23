/**
 * CYBERDRIVE 2099 — Token-bucket rate limiting, keyed per device and per IP.
 *
 * Each key gets `capacity` tokens that refill at `refillPerSec`. A request
 * takes `cost` tokens or is refused with the time until enough have refilled.
 * Buckets live in memory (single local process) and the map is bounded:
 * full buckets are dropped first, then the least recently used.
 */

export class RateLimiter {
  /**
   * @param {{ capacity: number, refillPerSec: number, now?: () => number, maxKeys?: number }} opts
   */
  constructor(opts) {
    if (!(opts.capacity > 0) || !(opts.refillPerSec > 0)) throw new RangeError('capacity and refillPerSec must be positive');
    this.capacity = opts.capacity;
    this.refillPerSec = opts.refillPerSec;
    this.now = opts.now || (() => Date.now());
    this.maxKeys = opts.maxKeys || 10_000;
    /** @type {Map<string, { tokens: number, at: number }>} */
    this.buckets = new Map();
  }

  /**
   * @param {string} key
   * @param {number} [cost]
   * @returns {{ ok: boolean, remaining: number, retryAfterMs: number }}
   */
  take(key, cost = 1) {
    const now = this.now();
    let b = this.buckets.get(key);
    if (b) {
      // The wall clock can step back (NTP, manual change): never take tokens away for it.
      const elapsedMs = Math.max(0, now - b.at);
      b.tokens = Math.min(this.capacity, b.tokens + (elapsedMs / 1000) * this.refillPerSec);
      b.at = now;
      this.buckets.delete(key); // re-insert to keep LRU order
    } else {
      this._evictIfFull(now);
      b = { tokens: this.capacity, at: now };
    }
    this.buckets.set(key, b);
    if (b.tokens >= cost) {
      b.tokens -= cost;
      return { ok: true, remaining: Math.floor(b.tokens), retryAfterMs: 0 };
    }
    const retryAfterMs = Math.ceil(((cost - b.tokens) / this.refillPerSec) * 1000);
    return { ok: false, remaining: 0, retryAfterMs };
  }

  /** @param {number} now */
  _evictIfFull(now) {
    if (this.buckets.size < this.maxKeys) return;
    for (const [k, b] of this.buckets) {
      const tokens = b.tokens + ((now - b.at) / 1000) * this.refillPerSec;
      if (tokens >= this.capacity) this.buckets.delete(k);
    }
    while (this.buckets.size >= this.maxKeys) {
      const oldest = this.buckets.keys().next().value;
      if (oldest === undefined) break;
      this.buckets.delete(oldest);
    }
  }
}

/**
 * Limits for the API: submits are expensive (a full re-simulation), reads are cheap.
 * @param {{ now?: () => number }} [opts]
 */
export function createLimits(opts = {}) {
  return {
    submitPerDevice: new RateLimiter({ capacity: 5, refillPerSec: 5 / 60, now: opts.now }),
    submitPerIp: new RateLimiter({ capacity: 20, refillPerSec: 20 / 60, now: opts.now }),
    readPerIp: new RateLimiter({ capacity: 120, refillPerSec: 2, now: opts.now })
  };
}
