// @vitest-environment jsdom
/**
 * Key bindings: every action in the settings menu follows its binding, selecting a weapon is
 * a request that cannot loop, and assigning a key triggers nothing else.
 */

import './helpers/noCanvas.js';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { InputSystem, DEFAULT_KEYBINDS, inputSystem } from '../src/systems/input.js';
import { WeaponSystem } from '../src/systems/weaponSystem.js';
import { eventBus, Events } from '../src/core/eventBus.js';
import { gameState, GameState } from '../src/core/state.js';
import { saveSystem } from '../src/core/save.js';

const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
const press = (code) => key('keydown', code);

/** @type {Array<() => void>} */
let offs;
/** @param {string} event @returns {any[][]} calls recorded so far */
function record(event) {
  const calls = [];
  offs.push(eventBus.on(event, (...args) => calls.push(args)));
  return calls;
}

beforeEach(() => {
  offs = [];
  inputSystem.resetBindings();
  gameState.transitionTo(GameState.MENU);
  gameState.transitionTo(GameState.PLAYING);
});
afterEach(() => {
  offs.forEach((off) => off());
  inputSystem.resetBindings();
  gameState.transitionTo(GameState.MENU);
});

describe('remapped keys', () => {
  it('fire and EMP follow the bindings the settings menu shows', () => {
    const shots = record(Events.PLAYER_FIRE);
    const emps = record(Events.PLAYER_EMP);
    press(DEFAULT_KEYBINDS.fire);
    press(DEFAULT_KEYBINDS.emp);
    expect([shots.length, emps.length]).toEqual([1, 1]);

    inputSystem.rebind('fire', 'KeyJ');
    inputSystem.rebind('emp', 'KeyK');
    press('KeyE'); // the old EMP key
    press('KeyJ');
    press('KeyK');
    expect([shots.length, emps.length]).toEqual([2, 2]);
  });

  it('boosting never fires, also with a save from when fire sat on the boost key', () => {
    saveSystem.setSetting('keybinds', { ...DEFAULT_KEYBINDS, fire: 'Space' });
    const old = new InputSystem();
    old.destroy();
    expect(old.bindings.fire).toBe(DEFAULT_KEYBINDS.fire);
    const shots = record(Events.PLAYER_FIRE);
    press('Space');
    expect(shots.length).toBe(0);
  });

  it('every button in the settings grid is a real action and shows its default key', () => {
    const doc = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
    const buttons = [...doc.querySelectorAll('.rebind-btn')];
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) {
      const action = b.getAttribute('data-rebind');
      expect(b.textContent, action).toBe(inputSystem.getKeyLabel(DEFAULT_KEYBINDS[action]));
    }
  });

  it('assigning a key does not also trigger its shortcut, and Escape cancels', () => {
    const others = [];
    const onKey = (e) => others.push(e.code);
    window.addEventListener('keydown', onKey);
    inputSystem.listenForNextKey('boost');
    press('KeyC');
    expect(inputSystem.bindings.boost).toBe('KeyC');
    inputSystem.listenForNextKey('boost');
    press('Escape');
    window.removeEventListener('keydown', onKey);
    expect(inputSystem.bindings.boost).toBe('KeyC');
    expect(inputSystem.listeningForAction).toBe(null);
    expect(others).toEqual([]);
  });

  it('swaps the keys when an action is given a key that is in use', () => {
    inputSystem.rebind('fire', DEFAULT_KEYBINDS.emp);
    expect(inputSystem.bindings.fire).toBe(DEFAULT_KEYBINDS.emp);
    expect(inputSystem.bindings.emp).toBe(DEFAULT_KEYBINDS.fire);
    const keys = Object.values(inputSystem.bindings);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('releases rear view when the race resumes after the key-up was lost', () => {
    const views = record(Events.REAR_VIEW_TOGGLE);
    press(DEFAULT_KEYBINDS.rearView);
    inputSystem.reset();
    expect(views.map(([on]) => on)).toEqual([true, false]);
  });
});

describe('weapon selection', () => {
  it('asks once, equips once and announces once', () => {
    const weapons = new WeaponSystem();
    // the wiring in main.js, which cannot be imported without a GPU
    expect(readFileSync('src/main.js', 'utf8')).not.toMatch(/on\(Events\.WEAPON_SWITCH/);
    offs.push(eventBus.on(Events.WEAPON_SELECT_REQUEST, (_slot, id) => weapons.setPrimaryWeapon(id)));
    const switched = record(Events.WEAPON_SWITCH);
    press('Digit2');
    expect(weapons.primaryWeaponId).toBe('HYPER_RAILGUN');
    expect(switched).toEqual([['primary', 'HYPER_RAILGUN', undefined, undefined, undefined]]);
  });
});
