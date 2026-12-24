// @vitest-environment jsdom
/** Every menu can be used with a gamepad, and Start pauses. */
import './helpers/noCanvas.js';
import { FakeAudioContext } from './helpers/fakeAudio.js';
import { afterAll, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { gameState, GameState } from '../src/core/state.js';
import { eventBus, Events } from '../src/core/eventBus.js';
import { inputSystem } from '../src/systems/input.js';
import { saveSystem } from '../src/core/save.js';

const A = 0;
const B = 1;
const START = 9;
const UP = 12;
const DOWN = 13;
const RIGHT = 15;

const $ = (id) => document.getElementById(id);
const settle = () => new Promise((resolve) => setTimeout(resolve));
const state = (...held) => ({ axes: [0, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: held.includes(i), value: held.includes(i) ? 1 : 0 })) });

let menus;
let pad;
const press = async (...buttons) => {
  pad.poll(state(...buttons), 0.016);
  pad.poll(state(), 0.016);
  await settle();
};

beforeAll(async () => {
  vi.stubGlobal('AudioContext', FakeAudioContext);
  document.body.innerHTML = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html').body.innerHTML;
  menus = (await import('../src/ui/menus.js')).menuManager;
  gameState.on(GameState.PLAYING, () => menus.setScreen(GameState.PLAYING));
  gameState.on(GameState.PAUSED, () => menus.setScreen(GameState.PAUSED));
  eventBus.on(Events.TOGGLE_PAUSE, () => gameState.transitionTo(gameState.is(GameState.PLAYING) ? GameState.PAUSED : GameState.PLAYING));
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(async () => {
  const { MenuGamepad } = await import('../src/ui/menuGamepad.js');
  pad = new MenuGamepad({ getPad: () => null });
  document.activeElement?.blur?.();
  gameState.transitionTo(GameState.MENU);
  menus.setScreen(GameState.MENU);
  await settle();
  pad.poll(state(), 0.016);
});

describe('gamepad in the menus', () => {
  it('starts a race from the main menu: first press shows START, second one presses it', async () => {
    await press(A);
    expect(document.activeElement).toBe($('btn-launch'));
    expect(gameState.current).toBe(GameState.MENU);
    await press(A);
    expect(gameState.current).toBe(GameState.PLAYING);
  });

  it('ignores the press that connected it and buttons held since the race', async () => {
    const { MenuGamepad } = await import('../src/ui/menuGamepad.js');
    const fresh = new MenuGamepad({ getPad: () => null });
    $('btn-launch').focus();
    fresh.poll(state(A), 0.016);
    fresh.poll(state(A), 0.016);
    expect(gameState.current).toBe(GameState.MENU);

    gameState.transitionTo(GameState.PLAYING);
    pad.poll(state(A), 0.016); // boosting
    gameState.transitionTo(GameState.PAUSED);
    await settle();
    expect(document.activeElement).toBe($('btn-resume'));
    pad.poll(state(A), 0.016);
    expect(gameState.current).toBe(GameState.PAUSED);
  });

  it('pauses and resumes with Start, but not from the settings', async () => {
    gameState.transitionTo(GameState.PLAYING);
    await press(START);
    expect(gameState.current).toBe(GameState.PAUSED);
    menus.openSettings();
    await settle();
    await press(START);
    expect(gameState.current).toBe(GameState.PAUSED);
    await press(B);
    expect($('settings-modal').classList.contains('hidden')).toBe(true);
    await press(START);
    expect(gameState.current).toBe(GameState.PLAYING);
  });

  it('does not press menu buttons while driving', async () => {
    const clicks = vi.fn();
    $('btn-race-pause').addEventListener('click', clicks);
    gameState.transitionTo(GameState.PLAYING);
    $('btn-race-pause').focus();
    await press(A);
    await press(DOWN);
    expect(clicks).not.toHaveBeenCalled();
    expect(document.activeElement).toBe($('btn-race-pause'));
  });

  it('reaches every control of the settings and changes sliders and lists', async () => {
    menus.openSettings();
    await settle();
    const seen = new Set([document.activeElement]);
    for (let i = 0; i < 60; i++) {
      await press(DOWN);
      seen.add(document.activeElement);
    }
    const all = [...$('settings-modal').querySelectorAll('button, input, select')].filter((el) => !el.disabled);
    expect(all.filter((el) => !seen.has(el)).map((el) => el.id || el.textContent)).toEqual([]);

    $('vol-music').value = '50';
    $('vol-music').focus();
    await press(RIGHT);
    expect(saveSystem.getSetting('volMusic')).toBe(55);
    expect(document.activeElement).toBe($('vol-music'));
    $('select-colorblind').value = 'none';
    $('select-colorblind').focus();
    await press(RIGHT);
    expect($('select-colorblind').value).toBe('deuteranopia');
    expect(document.body.dataset.colorblind).toBe('deuteranopia');
    await press(UP);
    expect($('settings-modal').contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe($('select-colorblind'));

    const rebind = document.querySelector('[data-rebind="boost"]');
    rebind.focus();
    await press(A);
    expect(inputSystem.listeningForAction).toBe('boost');
    await press(B);
    expect(inputSystem.listeningForAction).toBe(null);
    expect($('settings-modal').classList.contains('hidden')).toBe(false);
    await press(B);
    expect($('settings-modal').classList.contains('hidden')).toBe(true);
  });
});
