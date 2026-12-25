// @vitest-environment jsdom
/** The photo studio belongs to a race: it holds the race while it is open and closes with it. */
import { describe, it, expect, beforeAll } from 'vitest';
import './helpers/noCanvas.js';
import { gameState, GameState } from '../src/core/state.js';
import { cameraSystem } from '../src/graphics/camera.js';
import '../src/systems/input.js';
import { PhotoModeUI } from '../src/ui/photoMode.js';

describe('photo mode at the end of a race', () => {
  let photo;
  const overlay = () => document.getElementById('photo-mode-overlay');
  beforeAll(() => {
    document.body.innerHTML = '<div id="hud-overlay"></div><div id="photo-mode-overlay" class="hidden"></div>';
    photo = new PhotoModeUI();
    photo.init();
  });

  it.each([GameState.GAMEOVER, GameState.MENU, GameState.CAREER_HUB])('closes when the race goes to %s', (end) => {
    gameState.transitionTo(GameState.PLAYING);
    photo.open();
    gameState.transitionTo(end);
    expect(photo.active).toBe(false);
    expect(cameraSystem.isPhotoMode).toBe(false);
    expect(overlay().classList.contains('hidden')).toBe(true);
  });

  it('holds the race while it is open', () => {
    gameState.transitionTo(GameState.PLAYING);
    photo.open();
    expect(gameState.current).toBe(GameState.PHOTO_MODE); // physics, clock and weapons need PLAYING
    photo.close();
    expect(gameState.current).toBe(GameState.PLAYING);
    gameState.transitionTo(GameState.MENU);
  });

  it.each(['KeyP', 'Escape'])('%s closes it and goes on with the race', (code) => {
    const key = (target) => target.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
    const slider = overlay().appendChild(document.createElement('input'));
    gameState.transitionTo(GameState.PLAYING);
    photo.open();
    key(slider);
    expect(photo.active).toBe(false);
    expect(gameState.current).toBe(GameState.PLAYING);
    gameState.transitionTo(GameState.MENU);
  });
});
