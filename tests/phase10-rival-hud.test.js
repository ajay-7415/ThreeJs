// @vitest-environment jsdom
/**
 * Solo modes hide the rival HUD: no stale "P1 DRIVER +0.0s" ticker, no "12th / 12"
 * race position in a Time Trial. Regression for the always-visible boss/standings HUD.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RaceOverlaysUI } from '../src/ui/raceOverlays.js';
import { eventBus, Events } from '../src/core/eventBus.js';
import { GameModeId } from '../src/config/constants.js';
import { GAME_MODE_SPECS } from '../src/modes/gameModes.js';

describe('rival HUD visibility', () => {
  /** @type {RaceOverlaysUI} */
  let overlays;
  beforeAll(() => {
    document.body.innerHTML = `
      <div class="hud-card glass-hud pos-card"><div id="hud-position">12th / 12</div></div>
      <div id="standings-ticker" class="standings-ticker glass-hud hidden"></div>`;
    overlays = new RaceOverlaysUI();
    overlays.init();
  });

  it('a Time Trial hides the position card and the ticker', () => {
    eventBus.emit(Events.RACE_SESSION_START, { modeId: GameModeId.TIME_TRIAL });
    expect(document.querySelector('.pos-card').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('standings-ticker').classList.contains('hidden')).toBe(true);
  });

  it('a rival race shows the position card, and the ticker once standings arrive', () => {
    expect(GAME_MODE_SPECS[GameModeId.GRAND_PRIX].hasRivals).toBe(true);
    eventBus.emit(Events.RACE_SESSION_START, { modeId: GameModeId.GRAND_PRIX });
    expect(document.querySelector('.pos-card').classList.contains('hidden')).toBe(false);
    const ticker = document.getElementById('standings-ticker');
    expect(ticker.classList.contains('hidden')).toBe(true);
    eventBus.emit(Events.GRAND_PRIX_STANDINGS, [
      { id: 'player', name: 'YOU', isPlayer: true, gap: 0 },
      { id: 'ai_1', name: 'VIPER', isPlayer: false, gap: 0.8 }
    ]);
    expect(ticker.classList.contains('hidden')).toBe(false);
    expect(ticker.textContent).toContain('VIPER');
  });

  it('every element the HUD toggles with .hidden has a CSS rule that hides it', () => {
    const css = readFileSync(resolve(process.cwd(), 'style.css'), 'utf8');
    for (const cls of ['boss-hud-container', 'boss-warning-banner', 'standings-ticker', 'hud-card']) {
      expect(css).toMatch(new RegExp(`\\.${cls}\\.hidden`));
    }
  });
});
