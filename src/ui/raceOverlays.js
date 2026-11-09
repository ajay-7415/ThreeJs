/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Live Race Overlays & Roguelike Augment Draft Modal
 * GEMINI.md §1.2, §3.3 & §6 Standard:
 * - Live 12-Car Grand Prix Standings Ticker (P1 - P12) with delta gaps
 * - Roguelike 3-Card Augment Draft Modal for sector transitions
 * - Radio Comms Transmission Banner with caller avatars
 * - Zero hot-path DOM allocations via element pooling and dirty checking
 */

import { eventBus, Events } from '../core/eventBus.js';
import { proceduralAudio } from '../audio/synthAudio.js';
import { gameState, GameState } from '../core/state.js';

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

    // Pre-allocate 12 standings rows
    for (let i = 0; i < 12; i++) {
      const row = document.createElement('div');
      row.className = 'standing-row';
      row.innerHTML = `
        <span class="st-pos">P${i + 1}</span>
        <span class="st-name">DRIVER</span>
        <span class="st-gap">+0.0s</span>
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
    eventBus.on(Events.RADIO_MESSAGE, (data) => {
      this.showRadioTransmission(data.callsign, data.message, data.avatar, data.color);
    });

    // 2. Augment Draft Trigger
    eventBus.on(Events.AUGMENT_DRAFT_START, (augments, onSelectCallback) => {
      this.openAugmentDraft(augments, onSelectCallback);
    });

    // 3. Sector Delta Split
    eventBus.on(Events.SECTOR_SPLIT_RECORDED, (data) => {
      this.showSectorSplit(data.sectorIndex, data.deltaSeconds);
    });

    // 4. Live Grid Standings Update
    eventBus.on(Events.GRID_STANDINGS_UPDATE, (standings) => {
      this.updateStandings(standings);
    });
  }

  updateStandings(standings) {
    if (!this.standingsTicker || !standings || standings.length === 0) return;

    // Check if standings changed
    let hash = '';
    const maxEntries = Math.min(this._standingRows.length, standings.length);
    for (let i = 0; i < maxEntries; i++) {
      hash += `${standings[i].id}:${Math.round(standings[i].gap * 10)}|`;
    }
    if (hash === this._lastPositionsHash) return;
    this._lastPositionsHash = hash;

    for (let i = 0; i < this._standingRows.length; i++) {
      const row = this._standingRows[i];
      if (i < standings.length) {
        const entry = standings[i];
        row.el.style.display = 'flex';
        row.posEl.textContent = `P${i + 1}`;
        row.nameEl.textContent = entry.name;
        
        if (entry.isPlayer) {
          row.el.classList.add('is-player');
          row.gapEl.textContent = 'YOU';
        } else {
          row.el.classList.remove('is-player');
          const gapStr = entry.gap >= 0 ? `+${entry.gap.toFixed(1)}s` : `${entry.gap.toFixed(1)}s`;
          row.gapEl.textContent = gapStr;
        }

        if (entry.color) {
          row.nameEl.style.color = entry.color;
        }
      } else {
        row.el.style.display = 'none';
      }
    }
  }

  showRadioTransmission(callsign, message, avatar = '📻', color = '#00ffff') {
    if (!this.radioBanner) return;

    if (this.radioAvatar) this.radioAvatar.textContent = avatar;
    if (this.radioCallsign) {
      this.radioCallsign.textContent = callsign;
      this.radioCallsign.style.color = color;
    }
    if (this.radioMessage) this.radioMessage.textContent = message;

    this.radioBanner.classList.remove('hidden');
    proceduralAudio.playLaserFire();

    if (this._radioTimeout) clearTimeout(this._radioTimeout);
    this._radioTimeout = setTimeout(() => {
      this.radioBanner.classList.add('hidden');
    }, 4500);
  }

  showSectorSplit(sectorIndex, deltaSeconds) {
    if (!this.sectorDeltaOverlay) return;

    const isAhead = deltaSeconds <= 0;
    const sign = isAhead ? '-' : '+';
    const absVal = Math.abs(deltaSeconds).toFixed(2);
    const color = isAhead ? '#00ff88' : '#ef4444';

    this.sectorDeltaOverlay.textContent = `SECTOR 0${sectorIndex + 1} SPLIT: ${sign}${absVal}s`;
    this.sectorDeltaOverlay.style.color = color;
    this.sectorDeltaOverlay.style.textShadow = `0 0 12px ${color}`;
    this.sectorDeltaOverlay.classList.remove('hidden');

    if (this._deltaTimeout) clearTimeout(this._deltaTimeout);
    this._deltaTimeout = setTimeout(() => {
      this.sectorDeltaOverlay.classList.add('hidden');
    }, 3200);
  }

  openAugmentDraft(augments, onSelectCallback) {
    if (!this.draftModal || !this.draftCardsContainer) return;

    this.draftCardsContainer.innerHTML = '';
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
      this.draftCardsContainer.appendChild(card);
    });

    this.draftModal.classList.remove('hidden');
    proceduralAudio.playLaserFire();
  }

  closeAugmentDraft() {
    if (this.draftModal) {
      this.draftModal.classList.add('hidden');
    }
  }
}

export const raceOverlaysUI = new RaceOverlaysUI();
