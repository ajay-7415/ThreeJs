/**
 * CYBERDRIVE 2099 — Anonymous identity.
 *
 * Players have no accounts. The client generates a random device id once and
 * keeps it in localStorage; the server stores it with a display name. No
 * email, no IP, nothing personal is stored. Display names are trimmed,
 * limited to a safe character set and length, and rejected when they contain
 * profanity (checked on a normalised form, so "B4DW0RD" and "b.a.d" count).
 */

import { checkDeviceId, LIMITS } from '../shared/protocol.js';

export { checkDeviceId };

/**
 * Blocked anywhere in the normalised name. Kept short on purpose: this is a
 * small local leaderboard, not a moderation system.
 */
const BLOCKED_SUBSTRINGS = Object.freeze([
  'fuck', 'shit', 'cunt', 'bitch', 'whore', 'slut', 'fag', 'retard', 'rapist', 'nazi', 'hitler',
  'pussy', 'penis', 'vagina', 'asshole', 'dickhead', 'wank', 'twat', 'bollock'
]);

/**
 * Blocked anywhere, but only with a doubled "g": matched before repeats are folded, because
 * the folded form is also inside NIGHT, KNIGHT and MIDNIGHT.
 */
const BLOCKED_UNFOLDED = /n+i+g{2,}/;

/** Blocked only as a whole word (they appear inside innocent names: Cassandra, Hancock). */
const BLOCKED_WORDS = Object.freeze(['ass', 'cock', 'dick', 'cum', 'sex', 'rape', 'tit', 'tits', 'porn', 'anal']);

const LEET = /** @type {Record<string, string>} */ ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i', '|': 'i' });

/**
 * @param {string} text
 * @param {boolean} [collapse] fold repeated letters ("fuuuck" -> "fuck")
 * @returns {string} lowercase letters only, leetspeak folded
 */
export function normaliseForFilter(text, collapse = true) {
  let out = '';
  for (const ch of text.normalize('NFKD').toLowerCase()) {
    const c = LEET[ch] || ch;
    if (c >= 'a' && c <= 'z') out += c;
  }
  return collapse ? out.replace(/(.)\1+/g, '$1') : out;
}

/** @param {string} name */
export function containsProfanity(name) {
  const flat = normaliseForFilter(name); // repeats already collapsed
  for (const bad of BLOCKED_SUBSTRINGS) {
    if (flat.includes(bad.replace(/(.)\1+/g, '$1'))) return true;
  }
  if (BLOCKED_UNFOLDED.test(normaliseForFilter(name, false))) return true;
  // Whole words are compared without folding repeats, so "AS" is not "ASS".
  const words = name.normalize('NFKD').toLowerCase().split(/[^a-z0-9@$!|]+/).map((w) => normaliseForFilter(w, false)).filter(Boolean);
  for (const w of words) {
    if (BLOCKED_WORDS.includes(w)) return true;
  }
  return false;
}

/**
 * Clean a display name: keep letters, digits, space, _ . -; collapse spaces;
 * enforce length; reject profanity.
 * @param {unknown} raw
 * @returns {{ ok: true, value: string } | { ok: false, error: string }}
 */
export function sanitizeDisplayName(raw) {
  if (typeof raw !== 'string') return { ok: false, error: 'name must be text' };
  const cleaned = raw
    .normalize('NFKC')
    .replace(/[^A-Za-z0-9 _.-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  if (cleaned.length < LIMITS.NAME_MIN) return { ok: false, error: `name needs ${LIMITS.NAME_MIN}-${LIMITS.NAME_MAX} letters or digits` };
  if (cleaned.length > LIMITS.NAME_MAX) return { ok: false, error: `name is longer than ${LIMITS.NAME_MAX} characters` };
  if (containsProfanity(cleaned)) return { ok: false, error: 'name is not allowed' };
  return { ok: true, value: cleaned };
}

/**
 * Remember the device's current display name.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} deviceId
 * @param {string} name   already sanitised
 * @param {number} now
 */
export function upsertDevice(db, deviceId, name, now) {
  db.prepare(`
    INSERT INTO devices (device_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at
  `).run(deviceId, name, now, now);
}
