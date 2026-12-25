/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Live Race Overlays & Roguelike Augment Draft Modal
 * GEMINI.md §1.2, §3.3 & §6 Standard:
 * - Standings: the leader, the cars around the player and their gaps to the player
 * - Roguelike 3-Card Augment Draft Modal for sector transitions
 * - Rival radio, in the one place for messages (#hud-messages)
 * - Zero hot-path DOM allocations via element pooling and dirty checking
 */

import { eventBus, Events } from '../core/eventBus.js';
import { proceduralAudio } from '../audio/synthAudio.js';
import { gameState, GameState } from '../core/state.js';
import { raceDirector } from '../systems/raceDirector.js';
import { GAME_MODE_SPECS } from '../modes/gameModes.js';
import { GameModeId } from '../config/constants.js';

/**
 * A driver's surname: 'KAELEN "ZERO" VANCE' is VANCE.
 * @param {string} name
 */
function shortName(name) {
  return String(name).trim().split(/\s+/).pop() || '';
}

/** Rows of the standings: the leader, the car ahead, the player and the car behind. */
const STANDING_ROWS = 4;

/**
 * Places worth showing: the leader and the cars next to the player.
 * @param {number} count
 * @param {number} player index of the player, or -1
 * @returns {number[]} indices, first place first
 */
export function placesToShow(count, player) {
  const rows = Math.min(STANDING_ROWS, count);
  if (player < 0) return Array.from({ length: rows }, (_, i) => i);
  const near = rows - 1; // next to the leader
  const from = Math.max(1, Math.min(player - 1, count - near));
  return [0, ...Array.from({ length: near }, (_, i) => from + i)];
}

/**
 * Gap to the leader in seconds. Grid competitors carry `gapSeconds`;
 * older callers passed `gap`.
 * @param {{ gapSeconds?: number, gap?: number }} entry
 */
function gapOf(entry) {
  const g = entry.gapSeconds ?? entry.gap ?? 0;
  return Number.isFinite(g) ? g : 0;
}

export class RaceOverlaysUI {
  constructor() {
    this.standingsTicker = null;
    this.radioBanner = null;
    this.radioAvatar = null;
    this.radioCallsign = null;
    this.radioMessage = null;
    this.draftModal = null;
    this.draftCardsContainer = null;
    this.sectorDeltaOverlay = null;

    this._radioTimeout = null;
    this._deltaTimeout = null;
    this._standingRows = [];
    this._lastPositionsHash = '';
    /** Number keys while the draft is open. @type {((e: KeyboardEvent) => void)|null} */
    this._draftKeys = null;
  }

  init() {
    if (typeof document === 'undefined') return;

    this.standingsTicker = document.getElementById('standings-ticker');
    this.radioBanner = document.getElementById('radio-banner');
    this.radioAvatar = document.getElementById('radio-avatar');
    this.radioCallsign = document.getElementById('radio-callsign');
    this.radioMessage = document.getElementById('radio-message');
    this.draftModal = document.getElementById('augment-draft-modal');
    this.draftCardsContainer = document.getElementById('augment-cards-container');
    this.sectorDeltaOverlay = document.getElementById('sector-delta-overlay');

    this._buildStandingsPool();
    this._bindEvents();
  }

  _buildStandingsPool() {
    if (!this.standingsTicker) return;
    this.standingsTicker.innerHTML = '';
    this._standingRows = [];

    for (let i = 0; i < STANDING_ROWS; i++) {
      const row = document.createElement('div');
      row.className = 'standing-row';
      row.innerHTML = `
        <span class="st-pos">${i + 1}</span>
        <span class="st-name">DRIVER</span>
        <span class="st-gap"></span>
      `;
      this.standingsTicker.appendChild(row);
      this._standingRows.push({
        el: row,
        posEl: row.querySelector('.st-pos'),
        nameEl: row.querySelector('.st-name'),
        gapEl: row.querySelector('.st-gap')
      });
    }
  }

  _bindEvents() {
    // 1. Radio Comms Broadcast
    // Rival radio (ai/rivalBrain.js emits { sender, name, team, quote, color })
    eventBus.on(Events.RADIO_COMMS, (data) => {
      if (!data) return;
      this.showRadioTransmission(
        data.sender || data.name || 'UNKNOWN',
        data.quote || '',
        data.avatar || ''
      );
    });

    // 2. Augment Draft Trigger
    // (systems/raceDirector.js emits the three draft cards)
    eventBus.on(Events.AUGMENT_DRAFT_OPEN, (augments) => {
      this.openAugmentDraft(augments, (aug) => raceDirector.selectAugment(aug.id));
    });

    // 3. Sector Delta Split
    // (raceDirector.recordSectorSplit emits splitNumber (1-based), splitTime, deltaSeconds)
    eventBus.on(Events.SECTOR_SPLIT_TIME, (splitNumber, splitTime, deltaSeconds) => {
      this.showSectorSplit(Math.max(0, (splitNumber | 0) - 1), deltaSeconds, splitTime);
    });

    // 4. Rival-only HUD: a solo mode (Time Trial, licence drills) shows no grid standings
    // or race position; the ticker stays hidden until the grid reports standings.
    eventBus.on(Events.RACE_SESSION_START, (info) => {
      const spec = info ? GAME_MODE_SPECS[info.modeId] : null;
      this.setRivalHudVisible(!!(spec && spec.hasRivals));
      // Points and distance are the aim of an endless run; in a lap race only the clock counts.
      const hud = document.getElementById('hud-overlay');
      hud?.classList.toggle('is-lap-race', !!(info && info.laps > 0));
      hud?.classList.toggle('is-solo', info?.modeId === GameModeId.TIME_TRIAL);
    });

    // 5. Live Grid Standings Update
    // (ai/grandPrixGrid.js emits the competitor list, sorted P1 first, every 0.25 s)
    eventBus.on(Events.GRAND_PRIX_STANDINGS, (standings) => {
      this.updateStandings(standings);
    });
  }

  /**
   * Show or hide the race-position card; always hides the standings ticker until the
   * next standings update arrives (so stale rows from a previous race never show).
   * @param {boolean} visible
   */
  setRivalHudVisible(visible) {
    const doc = typeof document !== 'undefined' ? document : null;
    const posCard = doc ? doc.querySelector('.pos-card') : null;
    if (posCard) posCard.classList.toggle('hidden', !visible);
    if (this.standingsTicker) this.standingsTicker.classList.add('hidden');
    this._lastPositionsHash = '';
  }

  updateStandings(standings) {
    if (!this.standingsTicker || !standings || standings.length === 0) return;
    this.standingsTicker.classList.remove('hidden');

    const player = standings.findIndex((entry) => entry.isPlayer);
    const own = player >= 0 ? gapOf(standings[player]) : 0;
    const places = placesToShow(standings.length, player);
    let hash = '';
    for (const i of places) hash += `${i}:${standings[i].id}:${Math.round((gapOf(standings[i]) - own) * 10)}|`;
    if (hash === this._lastPositionsHash) return;
    this._lastPositionsHash = hash;

    this._standingRows.forEach((row, n) => {
      const entry = standings[places[n]];
      row.el.classList.toggle('hidden', !entry);
      if (!entry) return;
      row.el.classList.toggle('is-player', !!entry.isPlayer);
      row.el.classList.toggle('is-after-gap', n === 1 && places[1] > 1);
      row.posEl.textContent = String(places[n] + 1);
      row.nameEl.textContent = entry.isPlayer ? 'YOU' : shortName(entry.name);
      // Seconds to the player: minus is ahead of you, plus is behind you.
      const gap = Math.round((gapOf(entry) - own) * 10) / 10;
      row.gapEl.textContent = entry.isPlayer || player < 0 ? '' : `${places[n] > player ? '+' : '−'}${Math.abs(gap).toFixed(1)}`;
    });
  }

  showRadioTransmission(callsign, message, avatar = '') {
    if (!this.radioBanner) return;

    if (this.radioAvatar) this.radioAvatar.textContent = avatar;
    if (this.radioCallsign) {
      this.radioCallsign.textContent = callsign;
    }
    if (this.radioMessage) this.radioMessage.textContent = message;

    this.radioBanner.classList.remove('hidden');
    proceduralAudio.playRadioChirp();

    if (this._radioTimeout) clearTimeout(this._radioTimeout);
    this._radioTimeout = setTimeout(() => {
      this.radioBanner.classList.add('hidden');
    }, 4500);
  }

  /**
   * @param {number} sectorIndex   0-based sector within the lap
   * @param {number} deltaSeconds  vs. personal best (NaN when there is no reference yet)
   * @param {number} [splitSeconds] the sector time itself
   */
  showSectorSplit(sectorIndex, deltaSeconds, splitSeconds = NaN) {
    if (!this.sectorDeltaOverlay) return;

    const known = Number.isFinite(deltaSeconds);
    const behind = known && deltaSeconds > 0;
    const value = known
      ? `${behind ? '+' : '−'}${Math.abs(deltaSeconds).toFixed(2)}`
      : Number.isFinite(splitSeconds) ? splitSeconds.toFixed(2) : '';
    this.sectorDeltaOverlay.textContent = `SECTOR ${sectorIndex + 1}  ${value}`.trim();
    this.sectorDeltaOverlay.classList.toggle('is-behind', behind);
    this.sectorDeltaOverlay.classList.remove('hidden');

    if (this._deltaTimeout) clearTimeout(this._deltaTimeout);
    this._deltaTimeout = setTimeout(() => {
      this.sectorDeltaOverlay.classList.add('hidden');
    }, 3200);
  }

  openAugmentDraft(augments, onSelectCallback) {
    if (!this.draftModal || !this.draftCardsContainer) return;

    this.closeAugmentDraft();
    this.draftCardsContainer.innerHTML = '';
    const selects = [];
    const wasPlaying = gameState.is(GameState.PLAYING);
    if (wasPlaying) {
      gameState.transitionTo(GameState.PAUSED);
    }

    augments.forEach((aug, idx) => {
      const card = document.createElement('div');
      card.className = 'augment-card glass-hud';
      card.innerHTML = `
        <div class="aug-badge">KEY [${idx + 1}] // ${aug.rarity || 'RARE'}</div>
        <div class="aug-icon">${aug.icon || '⚡'}</div>
        <div class="aug-name">${aug.name}</div>
        <div class="aug-desc">${aug.desc}</div>
        <div class="aug-stat">${aug.statBadge || '+20% OVERDRIVE'}</div>
        <button class="cyber-btn primary select-aug-btn">SELECT AUGMENT [${idx + 1}]</button>
      `;

      const select = () => {
        this.closeAugmentDraft();
        if (wasPlaying) {
          gameState.transitionTo(GameState.PLAYING);
        }
        if (onSelectCallback) onSelectCallback(aug);
        eventBus.emit(Events.FLOATING_TEXT, `AUGMENT EQUIPPED // ${aug.name}`, '#00ff88');
        proceduralAudio.playUiClick();
      };

      card.addEventListener('click', select);
      selects.push(select);
      this.draftCardsContainer.appendChild(card);
    });

    // Capture phase: in a race the same keys pick a weapon.
    this._draftKeys = (e) => {
      const select = e.code.startsWith('Digit') ? selects[Number(e.code.slice(5)) - 1] : null;
      if (!select || e.repeat) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      select();
    };
    window.addEventListener('keydown', this._draftKeys, { capture: true });

    this.draftModal.classList.remove('hidden');
    proceduralAudio.playUiConfirm();
  }

  closeAugmentDraft() {
    if (this._draftKeys) window.removeEventListener('keydown', this._draftKeys, { capture: true });
    this._draftKeys = null;
    if (this.draftModal) {
      this.draftModal.classList.add('hidden');
    }
  }
}

export const raceOverlaysUI = new RaceOverlaysUI();
