// @vitest-environment jsdom
/**
 * Key bindings: every action in the settings menu follows its binding, selecting a weapon is
 * a request that cannot loop, and assigning a key triggers nothing else.
 */

import './helpers/noCanvas.js';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { InputSystem, DEFAULT_KEYBINDS, RESTART_HOLD_S, inputSystem } from '../src/systems/input.js';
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

describe('restart control', () => {
  /** Poll for some seconds at 60 frames per second. */
  const wait = (seconds) => { for (let i = 0; i < Math.round(seconds * 60); i++) inputSystem.poll(1 / 60); };

  it('restarts after a hold, and not again until it was let go', () => {
    const restarts = record(Events.RESTART_RACE);
    press('Backspace');
    wait(RESTART_HOLD_S / 2);
    expect(inputSystem.restartProgress).toBeCloseTo(0.5, 1);
    key('keyup', 'Backspace');
    wait(1);
    expect([restarts.length, inputSystem.restartProgress]).toEqual([0, 0]); // a short press does nothing

    press('Backspace');
    wait(RESTART_HOLD_S + 0.1);
    expect(restarts).toHaveLength(1);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backspace', repeat: true })); // still held
    wait(3);
    expect(restarts).toHaveLength(1);
    key('keyup', 'Backspace');
    press('Backspace');
    wait(RESTART_HOLD_S + 0.1);
    expect(restarts).toHaveLength(2);
  });

  it('works the same on the gamepad Back button', () => {
    const restarts = record(Events.RESTART_RACE);
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    Object.defineProperty(navigator, 'getGamepads', { value: () => [{ axes: [0, 0], buttons }], configurable: true });
    try {
      buttons[8] = { pressed: true, value: 1 };
      inputSystem.reset(); // held since before the race
      wait(3);
      expect(restarts).toHaveLength(0);
      buttons[8] = { pressed: false, value: 0 };
      wait(0.1);
      buttons[8] = { pressed: true, value: 1 };
      wait(3);
      expect(restarts).toHaveLength(1);
    } finally {
      delete navigator.getGamepads;
    }
  });

  it('gets a free key in a save that uses its default for something else', () => {
    /** @type {Record<string, string>} */
    const older = { ...DEFAULT_KEYBINDS, fire: 'Backspace' };
    delete older.restart;
    saveSystem.setSetting('keybinds', older);
    const old = new InputSystem();
    old.destroy();
    expect(old.bindings.fire).toBe('Backspace');
    const keys = Object.values(old.bindings);
    expect(old.bindings.restart).toBeTruthy();
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('dodge input', () => {
  it('counts a tap that started and ended between two frames, exactly once', () => {
    press(DEFAULT_KEYBINDS.dodge);
    key('keyup', DEFAULT_KEYBINDS.dodge);
    expect(inputSystem.poll(0.016).dodge).toBe(true);
    expect(inputSystem.poll(0.016).dodge).toBe(true); // still waiting for a fixed step
    inputSystem.clearTaps();
    expect(inputSystem.poll(0.016).dodge).toBe(false);
  });

  it('is on gamepad button B, which no longer brakes', () => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    const pads = [{ axes: [0, 0], buttons }];
    Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });
    try {
      buttons[1] = { pressed: true, value: 1 };
      expect(inputSystem.poll(0.016)).toMatchObject({ dodge: true, brake: false });
      buttons[1] = { pressed: false, value: 0 };
      buttons[6] = { pressed: true, value: 1 };
      expect(inputSystem.poll(0.016)).toMatchObject({ dodge: false, brake: true });
    } finally {
      delete navigator.getGamepads;
    }
  });

  it('jump works the same way, on V and gamepad LB', () => {
    press(DEFAULT_KEYBINDS.jump);
    key('keyup', DEFAULT_KEYBINDS.jump);
    expect(inputSystem.poll(0.016)).toMatchObject({ jump: true, dodge: false });
    inputSystem.clearTaps();
    const emps = record(Events.PLAYER_EMP);
    const buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: i === 4, value: 0 }));
    Object.defineProperty(navigator, 'getGamepads', { value: () => [{ axes: [0, 0], buttons }], configurable: true });
    try {
      expect(inputSystem.poll(0.016).jump).toBe(true);
      expect(emps).toEqual([]);
    } finally {
      delete navigator.getGamepads;
    }
  });

  it('takes a free key when an older save already uses its default', () => {
    const before = { ...DEFAULT_KEYBINDS };
    delete before.dodge;
    delete before.jump;
    saveSystem.setSetting('keybinds', { ...before, parry: DEFAULT_KEYBINDS.dodge });
    const old = new InputSystem();
    old.destroy();
    expect(old.bindings.parry).toBe(DEFAULT_KEYBINDS.dodge);
    const keys = Object.values(old.bindings);
    expect(new Set(keys).size).toBe(keys.length);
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
