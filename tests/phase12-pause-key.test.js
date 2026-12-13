// @vitest-environment jsdom
/**
 * Expansion Phase 6 (QA) — Escape pauses a race.
 * Regression: the Escape/KeyP pause shortcut was dropped when KeyP became photo
 * mode, leaving no keyboard way to reach the pause screen.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { inputSystem } from '../src/systems/input.js';
import { eventBus, Events } from '../src/core/eventBus.js';
import { gameState, GameState } from '../src/core/state.js';

const press = (init) => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true, ...init }));

describe('Escape pause shortcut', () => {
  let toggles;
  let off;

  beforeEach(() => {
    toggles = 0;
    const fn = () => { toggles++; };
    eventBus.on(Events.TOGGLE_PAUSE, fn);
    off = () => eventBus.off(Events.TOGGLE_PAUSE, fn);
  });

  afterEach(() => {
    off();
    inputSystem.listeningForAction = null;
    gameState.transitionTo(GameState.MENU);
  });

  it('pauses while racing', () => {
    gameState.transitionTo(GameState.MENU);
    gameState.transitionTo(GameState.PLAYING);
    press();
    expect(toggles).toBe(1);
  });

  it('ignores Escape outside a race, held keys and key rebinding', () => {
    gameState.transitionTo(GameState.MENU);
    press();
    expect(toggles).toBe(0);
    gameState.transitionTo(GameState.PLAYING);
    press({ repeat: true });
    expect(toggles).toBe(0);
    inputSystem.listeningForAction = 'boost';
    press();
    expect(toggles).toBe(0);
  });

  it('decides before other Escape handlers change the state (no pause right after a resume)', () => {
    gameState.transitionTo(GameState.MENU);
    gameState.transitionTo(GameState.PLAYING);
    gameState.transitionTo(GameState.PAUSED);
    press();
    expect(toggles).toBe(1);
    const overlay = document.createElement('div');
    overlay.id = 'runtime-error-overlay';
    document.body.appendChild(overlay);
    const resume = () => gameState.transitionTo(GameState.PLAYING);
    document.body.addEventListener('keydown', resume);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
    document.body.removeEventListener('keydown', resume);
    overlay.remove();
    expect(gameState.current).toBe(GameState.PLAYING);
    expect(toggles).toBe(1);
  });
});
