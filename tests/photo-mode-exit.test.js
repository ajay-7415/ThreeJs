// @vitest-environment jsdom
/** The photo studio belongs to a race: it closes when the race is over. */
import { describe, it, expect, beforeAll } from 'vitest';
import './helpers/noCanvas.js';
import { gameState, GameState } from '../src/core/state.js';
import { cameraSystem } from '../src/graphics/camera.js';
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

  it('stays open over a paused race', () => {
    gameState.transitionTo(GameState.PLAYING);
    photo.open();
    gameState.transitionTo(GameState.PAUSED);
    expect(photo.active).toBe(true);
    gameState.transitionTo(GameState.MENU);
  });
});
