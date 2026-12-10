/**
 * Static wiring audit: catches listeners on event names that do not exist and
 * calls to audio methods that were never written. Both failed silently before
 * (EventBus swallows handler errors; Events.X of an unknown key is undefined).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Events } from '../src/core/eventBus.js';

const ROOTS = ['src', 'shared'];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = ROOTS.flatMap((r) => walk(r)).map((f) => ({ f, text: readFileSync(f, 'utf8') }));

describe('wiring audit', () => {
  it('every Events.X referenced in source is defined', () => {
    const missing = [];
    for (const { f, text } of files) {
      for (const m of text.matchAll(/\bEvents\.([A-Z][A-Z0-9_]*)/g)) {
        if (!(m[1] in Events)) missing.push(`${f}: Events.${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('every proceduralAudio method that is called exists', () => {
    const audio = readFileSync('src/audio/synthAudio.js', 'utf8');
    const defined = new Set([...audio.matchAll(/^ {2}(?:get |async )?([a-zA-Z_]\w*)\s*\(/gm)].map((m) => m[1]));
    const missing = [];
    for (const { f, text } of files) {
      for (const m of text.matchAll(/proceduralAudio\??\.(\w+)\s*\(/g)) {
        if (!defined.has(m[1])) missing.push(`${f}: proceduralAudio.${m[1]}()`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('every event the UI listens to is emitted somewhere (or explicitly external)', () => {
    // Events raised from outside src/ (DOM bridges, server) or reserved for upcoming scenes.
    const EXTERNAL = new Set(['SETTINGS_CHANGED']);
    const emitted = new Set();
    const listened = new Map();
    for (const { f, text } of files) {
      for (const m of text.matchAll(/emit\(\s*Events\.([A-Z_]+)/g)) emitted.add(m[1]);
      for (const m of text.matchAll(/\.on\(\s*Events\.([A-Z_]+)/g)) listened.set(m[1], f);
    }
    const dead = [...listened].filter(([k]) => !emitted.has(k) && !EXTERNAL.has(k)).map(([k, f]) => `${f}: ${k}`);
    expect(dead).toEqual([]);
  });
});
