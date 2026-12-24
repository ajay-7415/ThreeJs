// @vitest-environment jsdom
import './helpers/noCanvas.js';
import { FakeAudioContext } from './helpers/fakeAudio.js';
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { gameState, GameState } from '../src/core/state.js';
import { inputSystem } from '../src/systems/input.js';
import { eventBus, Events } from '../src/core/eventBus.js';

function pointer(id, type, pointerId) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId, pointerType: 'touch', clientX: 10 });
  document.getElementById(id).dispatchEvent(event);
}

afterAll(() => vi.unstubAllGlobals());

beforeAll(async () => {
  vi.stubGlobal('AudioContext', FakeAudioContext);
  const html = readFileSync('index.html', 'utf8');
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  await import('../src/ui/menus.js');
  gameState.transitionTo(GameState.MENU);
  gameState.transitionTo(GameState.PLAYING);
});

describe('race controls', () => {
  it('releases each finger independently without leaving mouse steering enabled', () => {
    pointer('touch-left-btn', 'pointerdown', 1);
    pointer('touch-boost-btn', 'pointerdown', 2);
    expect(inputSystem.poll(0.016)).toMatchObject({ steer: -1, boost: true });
    pointer('touch-boost-btn', 'pointerup', 2);
    expect(inputSystem.poll(0.016)).toMatchObject({ steer: -1, boost: false });
    pointer('touch-left-btn', 'pointermove', 1);
    pointer('touch-left-btn', 'pointercancel', 1);
    expect(inputSystem.poll(0.016).steer).toBe(0);
    pointer('touch-right-btn', 'pointerdown', 3);
    expect(inputSystem.poll(0.016).steer).toBe(1);
    pointer('touch-right-btn', 'lostpointercapture', 3);
    expect(inputSystem.poll(0.016).steer).toBe(0);
  });

  it('dodges once per tap while another finger keeps steering', () => {
    pointer('touch-right-btn', 'pointerdown', 4);
    pointer('touch-dodge-btn', 'pointerdown', 5);
    pointer('touch-dodge-btn', 'pointerup', 5);
    expect(inputSystem.poll(0.016)).toMatchObject({ steer: 1, dodge: true });
    inputSystem.clearTaps();
    expect(inputSystem.poll(0.016)).toMatchObject({ steer: 1, dodge: false });
    pointer('touch-right-btn', 'pointerup', 4);
  });

  it('requests pause from the button and Escape, ignoring auto-repeat and open settings', () => {
    let requests = 0;
    const off = eventBus.on(Events.TOGGLE_PAUSE, () => requests++);
    const esc = (repeat = false) => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', repeat }));
    document.getElementById('btn-race-pause').click();
    expect(requests).toBe(1);
    esc();
    esc(true);
    expect(requests).toBe(2);
    document.getElementById('settings-modal').classList.remove('hidden');
    esc();
    expect(requests).toBe(2);
    expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(true);
    off();
  });

  it('keeps the results on screen while boost is still held from the race', () => {
    const space = (repeat) => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', repeat }));
    gameState.transitionTo(GameState.GAMEOVER);
    space(true);
    expect(gameState.current).toBe(GameState.GAMEOVER);
    space(false);
    expect(gameState.current).toBe(GameState.PLAYING);
  });
});
