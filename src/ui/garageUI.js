/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Garage & Hypercar Customization Bay
 * GEMINI.md §1.2, §3.2 & §6 Standard:
 * - Interactive Aero Wings, Custom Wheel Rims, Cyber Liveries, and Neon Underglow studio
 * - Hypercar unlocking with credits balance checking
 * - Instant 3D vehicle assembly preview with real-time updates
 * - Saves complete player loadout to persistent storage
 */

import { CONFIG } from '../config/constants.js';
import { saveSystem } from '../core/save.js';
import { playerVessel } from '../entities/player.js';
import { eventBus, Events } from '../core/eventBus.js';
import { proceduralAudio } from '../audio/synthAudio.js';

export class GarageUI {
  constructor() {
    this.modal = null;
    this.creditsDisplay = null;
    this.wingContainer = null;
    this.rimContainer = null;
    this.liveryContainer = null;
    this.neonContainer = null;

    this.currentCategory = 'wings'; // 'wings', 'rims', 'liveries', 'neon'
  }

  init() {
    if (typeof document === 'undefined') return;

    this.modal = document.getElementById('garage-modal');
    this.creditsDisplay = document.getElementById('garage-credits');
    this.wingContainer = document.getElementById('garage-wings-list');
    this.rimContainer = document.getElementById('garage-rims-list');
    this.liveryContainer = document.getElementById('garage-liveries-list');
    this.neonContainer = document.getElementById('garage-neon-palette');

    this._bindControls();
  }

  _bindControls() {
    const btnOpen = document.getElementById('btn-open-garage');
    if (btnOpen) {
      btnOpen.addEventListener('click', () => this.open());
    }

    const btnClose = document.getElementById('btn-close-garage');
    if (btnClose) {
      btnClose.addEventListener('click', () => this.close());
    }

    // Category Tabs
    const tabs = document.querySelectorAll('.garage-tab-btn');
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        tabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        this.currentCategory = tab.getAttribute('data-category');
        this._showCategory(this.currentCategory);
        proceduralAudio.playUiClick();
      });
    });
  }

  open() {
    if (!this.modal) return;
    this.render();
    this.modal.classList.remove('hidden');
    proceduralAudio.playUiClick();
  }

  close() {
    if (!this.modal) return;
    this.modal.classList.add('hidden');
    proceduralAudio.playUiClick();
  }

  _showCategory(cat) {
    const cats = ['wings', 'rims', 'liveries', 'neon'];
    cats.forEach((c) => {
      const panel = document.getElementById(`garage-panel-${c}`);
      if (panel) {
        if (c === cat) panel.classList.remove('hidden');
        else panel.classList.add('hidden');
      }
    });
  }

  render() {
    const credits = saveSystem.get('credits') || 0;
    if (this.creditsDisplay) {
      this.creditsDisplay.textContent = credits.toLocaleString();
    }

    const loadout = saveSystem.getLoadout() || {
      shipIndex: 0,
      wingId: 'stock_gt',
      rimId: 'cyber_spoke',
      liveryId: 'factory',
      neonColor: '#00ffff'
    };

    // Rendering replaces the buttons: keep the keyboard on the same one.
    const partButtons = () => /** @type {NodeListOf<HTMLElement>} */ (this.modal.querySelectorAll('.part-btn'));
    const focused = Array.prototype.indexOf.call(partButtons(), document.activeElement);

    this._renderWings(loadout, credits);
    this._renderRims(loadout, credits);
    this._renderLiveries(loadout, credits);
    this._renderNeon(loadout);
    this._showCategory(this.currentCategory);
    if (focused >= 0) partButtons()[focused]?.focus();
  }

  _renderWings(loadout, credits) {
    if (!this.wingContainer) return;
    this.wingContainer.innerHTML = '';

    CONFIG.GARAGE_PARTS.AERO_WINGS.forEach((wing) => {
      const isEquipped = loadout.wingId === wing.id;
      const isUnlocked = wing.cost === 0 || saveSystem.isPartUnlocked('wings', wing.id);
      const card = document.createElement('div');
      card.className = `part-card glass-hud ${isEquipped ? 'equipped' : ''}`;
      card.innerHTML = `
        <div class="part-header">
          <span class="part-title">${wing.name}</span>
          <span class="part-badge ${isEquipped ? 'equipped' : ''}">
            ${isEquipped ? 'EQUIPPED' : (isUnlocked ? 'OWNED' : `${wing.cost} CR`)}
          </span>
        </div>
        <div class="part-stats">
          <span class="stat-tag">+${wing.statBonus.speed} SPEED</span>
          <span class="stat-tag">+${wing.statBonus.agility} GRIP</span>
        </div>
        <button class="cyber-btn part-btn ${isEquipped ? 'active' : ''}">
          ${isEquipped ? 'ACTIVE' : (isUnlocked ? 'EQUIP' : `BUY [${wing.cost} CR]`)}
        </button>
      `;

      const btn = card.querySelector('.part-btn');
      btn.addEventListener('click', () => {
        if (isEquipped) return;
        if (!isUnlocked) {
          if (credits < wing.cost) {
            eventBus.emit(Events.FLOATING_TEXT, 'INSUFFICIENT CREDITS', '#ef4444');
            return;
          }
          saveSystem.set('credits', credits - wing.cost);
          saveSystem.unlockPart('wings', wing.id);
        }
        playerVessel.setCustomization({ wingId: wing.id });
        this.render();
        proceduralAudio.playUiConfirm();
        eventBus.emit(Events.FLOATING_TEXT, `${wing.name} INSTALLED`, '#00ff88');
      });

      this.wingContainer.appendChild(card);
    });
  }

  _renderRims(loadout, credits) {
    if (!this.rimContainer) return;
    this.rimContainer.innerHTML = '';

    CONFIG.GARAGE_PARTS.WHEEL_RIMS.forEach((rim) => {
      const isEquipped = loadout.rimId === rim.id;
      const isUnlocked = rim.cost === 0 || saveSystem.isPartUnlocked('rims', rim.id);
      const card = document.createElement('div');
      card.className = `part-card glass-hud ${isEquipped ? 'equipped' : ''}`;
      card.innerHTML = `
        <div class="part-header">
          <span class="part-title">${rim.name}</span>
          <span class="part-badge ${isEquipped ? 'equipped' : ''}">
            ${isEquipped ? 'EQUIPPED' : (isUnlocked ? 'OWNED' : `${rim.cost} CR`)}
          </span>
        </div>
        <div class="part-stats">
          <span class="stat-tag">${rim.spokes} SPOKES</span>
          <span class="stat-tag">${Math.round(rim.glowRing * 100)}% GLOW</span>
        </div>
        <button class="cyber-btn part-btn ${isEquipped ? 'active' : ''}">
          ${isEquipped ? 'ACTIVE' : (isUnlocked ? 'EQUIP' : `BUY [${rim.cost} CR]`)}
        </button>
      `;

      const btn = card.querySelector('.part-btn');
      btn.addEventListener('click', () => {
        if (isEquipped) return;
        if (!isUnlocked) {
          if (credits < rim.cost) {
            eventBus.emit(Events.FLOATING_TEXT, 'INSUFFICIENT CREDITS', '#ef4444');
            return;
          }
          saveSystem.set('credits', credits - rim.cost);
          saveSystem.unlockPart('rims', rim.id);
        }
        playerVessel.setCustomization({ rimId: rim.id });
        this.render();
        proceduralAudio.playUiConfirm();
        eventBus.emit(Events.FLOATING_TEXT, `${rim.name} MOUNTED`, '#00ff88');
      });

      this.rimContainer.appendChild(card);
    });
  }

  _renderLiveries(loadout, credits) {
    if (!this.liveryContainer) return;
    this.liveryContainer.innerHTML = '';

    CONFIG.GARAGE_PARTS.LIVERIES.forEach((liv) => {
      const isEquipped = loadout.liveryId === liv.id;
      const isUnlocked = liv.cost === 0 || saveSystem.isPartUnlocked('liveries', liv.id);
      const card = document.createElement('div');
      card.className = `part-card glass-hud ${isEquipped ? 'equipped' : ''}`;
      card.innerHTML = `
        <div class="part-header">
          <span class="part-title">${liv.name}</span>
          <span class="part-badge ${isEquipped ? 'equipped' : ''}">
            ${isEquipped ? 'EQUIPPED' : (isUnlocked ? 'OWNED' : `${liv.cost} CR`)}
          </span>
        </div>
        <div class="part-stats">
          <span class="stat-tag">PREMIUM FINISH</span>
        </div>
        <button class="cyber-btn part-btn ${isEquipped ? 'active' : ''}">
          ${isEquipped ? 'ACTIVE' : (isUnlocked ? 'EQUIP' : `BUY [${liv.cost} CR]`)}
        </button>
      `;

      const btn = card.querySelector('.part-btn');
      btn.addEventListener('click', () => {
        if (isEquipped) return;
        if (!isUnlocked) {
          if (credits < liv.cost) {
            eventBus.emit(Events.FLOATING_TEXT, 'INSUFFICIENT CREDITS', '#ef4444');
            return;
          }
          saveSystem.set('credits', credits - liv.cost);
          saveSystem.unlockPart('liveries', liv.id);
        }
        playerVessel.setCustomization({ liveryId: liv.id });
        this.render();
        proceduralAudio.playUiConfirm();
        eventBus.emit(Events.FLOATING_TEXT, `${liv.name} APPLIED`, '#00ff88');
      });

      this.liveryContainer.appendChild(card);
    });
  }

  _renderNeon(loadout) {
    if (!this.neonContainer) return;
    this.neonContainer.innerHTML = '';

    CONFIG.GARAGE_PARTS.NEON_COLORS.forEach((neon) => {
      const isEquipped = (loadout.neonColor || '#00ffff').toLowerCase() === neon.hex.toLowerCase();
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.setAttribute('aria-label', neon.name);
      dot.setAttribute('aria-pressed', String(isEquipped));
      dot.className = `neon-color-swatch ${isEquipped ? 'active' : ''}`;
      dot.style.backgroundColor = neon.hex;
      dot.style.boxShadow = `0 0 10px ${neon.hex}`;
      dot.title = neon.name;

      dot.addEventListener('click', () => {
        playerVessel.setEngineColor(neon.hex);
        this.render();
        /** @type {HTMLElement|null} */ (this.neonContainer.querySelector('.active'))?.focus(); // render replaced the button
        proceduralAudio.playUiClick();
        eventBus.emit(Events.FLOATING_TEXT, `NEON: ${neon.name}`, neon.hex);
      });

      this.neonContainer.appendChild(dot);
    });
  }
}

export const garageUI = new GarageUI();
