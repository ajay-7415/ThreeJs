/**
 * Expansion Phase 0 — the custom hot-path allocation lint rule (GEMINI §1.2).
 */

import { describe, it } from 'vitest';
import { RuleTester } from 'eslint';
import rule from '../eslint-rules/no-hot-path-alloc.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { ecmaVersion: 2022, sourceType: 'module' } });

tester.run('no-hot-path-alloc', rule, {
  valid: [
    // Setup code may allocate.
    'class A { constructor() { this.v = new THREE.Vector3(); } }',
    'const _v = new THREE.Vector3(); function build() { return new THREE.Vector3(); }',
    // Hot code that reuses scratch objects is fine.
    'const _v = new THREE.Vector3(); class P { update(dt) { _v.set(0, 0, dt); this.pos.add(_v); } }',
    // Non-math types are not flagged (pools, maps built elsewhere).
    'function update() { const m = new Map(); }',
    // clone(source) with an argument is a copy, not a fresh allocation pattern we track.
    'function update() { a.clone(b); }',
    // Spread in call arguments does not allocate a new container.
    'function update() { fn(...args); }',
    { code: 'function update() { const a = [...b]; }', options: [{ checkSpread: false }] }
  ],
  invalid: [
    { code: 'class P { update(dt) { const v = new THREE.Vector3(); } }', errors: [{ messageId: 'newType' }] },
    { code: 'class P { _tick() { new Quaternion(); } }', errors: [{ messageId: 'newType' }] },
    { code: 'class P { _updateBolts() { q.setFromUnitVectors(new THREE.Vector3(0, 0, -1), d); } }', errors: [{ messageId: 'newType' }] },
    { code: 'function step() { const p = pos.clone(); }', errors: [{ messageId: 'clone' }] },
    // Callbacks inside a hot function are hot too.
    { code: 'function update() { list.forEach((x) => x.copy(new Color())); }', errors: [{ messageId: 'newType' }] },
    { code: 'const render = () => { const o = { ...state }; };', errors: [{ messageId: 'spread' }] },
    { code: 'obj.update = function () { return [...items]; };', errors: [{ messageId: 'spread' }] },
    {
      code: 'class P { tickAll() { new THREE.Vector3(); } }',
      options: [{ hotNames: ['^tickAll$'] }],
      errors: [{ messageId: 'newType' }]
    }
  ]
});
