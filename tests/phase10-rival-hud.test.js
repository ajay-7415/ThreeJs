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

    // bumper to bumper: the sign still says who is ahead
    eventBus.emit(Events.GRAND_PRIX_STANDINGS, [
      { id: 'ai_2', name: 'NYX', isPlayer: false, gap: 0 },
      { id: 'player', name: 'YOU', isPlayer: true, gap: 0.01 },
      { id: 'ai_1', name: 'VIPER', isPlayer: false, gap: 0.02 }
    ]);
    expect([...ticker.querySelectorAll('.st-gap')].map((el) => el.textContent).slice(0, 3)).toEqual(['−0.0', '', '+0.0']);
  });

  it('everything toggled with .hidden is hidden, the closed garage tabs too', () => {
    const css = readFileSync(resolve(process.cwd(), 'style.css'), 'utf8');
    expect(css).toMatch(/^\.hidden \{ display: none !important; \}$/m);
  });
});
