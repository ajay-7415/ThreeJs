// @ts-check
/**
 * CYBERDRIVE 2099 — Career shared helpers.
 * Small pure functions used by every career module: numeric sanitising for
 * untrusted input (GEMINI.md §2 "never trust parsed data"), deterministic
 * seeded RNG construction (§4.3) and safe object-key handling.
 * No DOM, no Three.js.
 */

import { SeededRNG } from '../core/rng.js';

/** Driver id used for the human player in finish orders and standings. */
export const PLAYER_ID = 'player';

/** Keys that must never be copied from untrusted objects (prototype pollution). */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
export function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * @param {string} key
 * @returns {boolean}
 */
export function isSafeKey(key) {
  return typeof key === 'string' && !FORBIDDEN_KEYS.has(key);
}

/**
 * Finite number clamped to [min, max], or `fallback` when not a finite number.
 * @param {unknown} v
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
export function toNum(v, min, max, fallback) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return v < min ? min : v > max ? max : v;
}

/**
 * Integer (truncated) clamped to [min, max], or `fallback` when not a finite number.
 * @param {unknown} v
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
export function toInt(v, min, max, fallback) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return toNum(Math.trunc(v), min, max, fallback);
}

/** Upper bound for any per-race counter read from untrusted input. */
export const MAX_COUNTER = 100000;

/**
 * Non-negative integer counter (0 for anything invalid).
 * @param {unknown} v
 * @returns {number}
 */
export function toCount(v) {
  return toInt(v, 0, MAX_COUNTER, 0);
}

/**
 * FNV-1a 32-bit hash (same algorithm as SeededRNG._hashString).
 * @param {string} str
 * @returns {number} unsigned 32-bit integer
 */
export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Build an independent SeededRNG seeded from the joined parts, so career
 * generation never disturbs the shared gameplay stream.
 * @param {...(string|number)} parts
 * @returns {SeededRNG}
 */
export function makeRng(...parts) {
  const rng = new SeededRNG();
  rng.setSeed(parts.join('|'));
  return rng;
}

/**
 * Recursively freeze a data table so content cannot be mutated at runtime.
 * @template T
 * @param {T} obj
 * @returns {Readonly<T>}
 */
export function deepFreeze(obj) {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const key of Object.keys(obj)) {
      deepFreeze(/** @type {any} */ (obj)[key]);
    }
  }
  return obj;
}

/**
 * Round to the nearest multiple of `step`.
 * @param {number} v
 * @param {number} step
 * @returns {number}
 */
export function roundTo(v, step) {
  return Math.round(v / step) * step;
}
