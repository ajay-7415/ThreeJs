/**
 * CYBERDRIVE 2099 - 3D Hangar Bay, Mission Debrief & Settings Modals
 * GEMINI.md §6 Standard
 * - 3D Ship selection & customization carousel
 * - Mission debrief with pilot rating (S+, S, A, B)
 * - Complete audio mixer, quality tiers, and accessibility configuration
 * - Instant restart flows with zero loading hitch
 */

import { CONFIG } from '../config/constants.js';
import { gameState, GameState } from '../core/state.js';
import { eventBus, Events } from '../core/eventBus.js';
import { saveSystem } from '../core/save.js';
import { playerVessel } from '../entities/player.js';
import { proceduralAudio } from '../audio/synthAudio.js';

class MenuManager {
  constructor() {
    // Screens
    this.menuScreen = document.getElementById('menu-screen');
    this.pauseScreen = document.getElementById('pause-screen');
    this.gameoverScreen = document.getElementById('gameover-screen');
    this.settingsModal = document.getElementById('settings-modal');
    this.howtoplayModal = document.getElementById('howtoplay-modal');
    this.techlabModal = document.getElementById('techlab-modal');
    this.loadingScreen = document.getElementById('loading-screen');
    this.techlabCredits = document.getElementById('techlab-credits');

    // Hangar Elements
    this.shipName = document.getElementById('ship-name');
    this.shipClass = document.getElementById('ship-class');
    this.statSpeed = document.getElementById('stat-speed');
    this.statSpeedVal = document.getElementById('stat-speed-val');
    this.statAccel = document.getElementById('stat-accel');
    this.statAccelVal = document.getElementById('stat-accel-val');
    this.statShield = document.getElementById('stat-shield');
    this.statShieldVal = document.getElementById('stat-shield-val');
    this.statAgility = document.getElementById('stat-agility');
    this.statAgilityVal = document.getElementById('stat-agility-val');
    this.playerCredits = document.getElementById('player-credits');
    this.highScoreDisplay = document.getElementById('menu-high-score');
    this.maxSectorDisplay = document.getElementById('menu-max-sector');
    this.flightTimeDisplay = document.getElementById('menu-flight-time');

    // Debrief Elements
    this.debriefRank = document.getElementById('debrief-rank');
    this.debriefScore = document.getElementById('debrief-score');
    this.debriefDistance = document.getElementById('debrief-distance');
    this.debriefTopSpeed = document.getElementById('debrief-topspeed');
    this.debriefOrbs = document.getElementById('debrief-orbs');
    this.debriefDrones = document.getElementById('debrief-drones');
    this.debriefMaxCombo = document.getElementById('debrief-maxcombo');

    this.selectedShipIndex = saveSystem.get('selectedShip') || 0;
    this.engineColor = saveSystem.get('engineColor') || '#00ffff';

    this._bindUI();
    this.updateHangarShip(this.selectedShipIndex);
  }

  _bindUI() {
    // 1. Launch Mission
    const btnLaunch = document.getElementById('btn-launch');
    const launchFlight = (e) => {
      if (e) e.stopPropagation();
      gameState.transitionTo(GameState.PLAYING);
    };
    if (btnLaunch) {
      btnLaunch.addEventListener('click', launchFlight);
      btnLaunch.addEventListener('pointerdown', launchFlight);
    }

    // 2. Ship Navigation
    const btnPrev = document.getElementById('btn-prev-ship');
    const btnNext = document.getElementById('btn-next-ship');
    if (btnPrev) {
      btnPrev.addEventListener('click', () => {
        const nextIdx = (this.selectedShipIndex - 1 + CONFIG.SHIPS.length) % CONFIG.SHIPS.length;
        this.updateHangarShip(nextIdx);
      });
    }
    if (btnNext) {
      btnNext.addEventListener('click', () => {
        const nextIdx = (this.selectedShipIndex + 1) % CONFIG.SHIPS.length;
        this.updateHangarShip(nextIdx);
      });
    }

    // Ship Pills
    const pills = document.querySelectorAll('.ship-pill');
    pills.forEach((pill) => {
      pill.addEventListener('click', () => {
        const idx = parseInt(pill.getAttribute('data-ship'), 10);
        this.updateHangarShip(idx);
      });
    });

    // Color Dots
    const colorDots = document.querySelectorAll('.color-dot');
    colorDots.forEach((dot) => {
      dot.addEventListener('click', () => {
        colorDots.forEach((d) => d.classList.remove('active'));
        dot.classList.add('active');
        const color = dot.getAttribute('data-color');
        this.engineColor = color;
        saveSystem.set('engineColor', color);
        playerVessel.setEngineColor(color);
      });
    });

    // 3. Pause Screen Controls
    const btnResume = document.getElementById('btn-resume');
    const btnRestart = document.getElementById('btn-restart');
    const btnQuitHangar = document.getElementById('btn-quit-hangar');
    const btnPauseSettings = document.getElementById('btn-pause-settings');

    if (btnResume) btnResume.addEventListener('click', () => gameState.transitionTo(GameState.PLAYING));
    if (btnRestart) btnRestart.addEventListener('click', () => gameState.transitionTo(GameState.PLAYING, { restart: true }));
    if (btnQuitHangar) btnQuitHangar.addEventListener('click', () => gameState.transitionTo(GameState.MENU));
    if (btnPauseSettings) btnPauseSettings.addEventListener('click', () => this.openSettings());

    // 4. Game Over Debrief Controls
    const btnQuickRestart = document.getElementById('btn-quick-restart');
    const btnDebriefHangar = document.getElementById('btn-debrief-hangar');

    if (btnQuickRestart) btnQuickRestart.addEventListener('click', () => gameState.transitionTo(GameState.PLAYING, { restart: true }));
    if (btnDebriefHangar) btnDebriefHangar.addEventListener('click', () => gameState.transitionTo(GameState.MENU));

    // 5. Settings Modal Controls
    const btnSettings = document.getElementById('btn-settings');
    const btnCloseSettings = document.getElementById('btn-close-settings');
    if (btnSettings) btnSettings.addEventListener('click', () => this.openSettings());
    if (btnCloseSettings) btnCloseSettings.addEventListener('click', () => this.closeSettings());

    // Tech Lab Modal Controls
    const btnTechLab = document.getElementById('btn-tech-lab');
    const btnCloseTechLab = document.getElementById('btn-close-techlab');
    if (btnTechLab) btnTechLab.addEventListener('click', () => this.openTechLab());
    if (btnCloseTechLab) btnCloseTechLab.addEventListener('click', () => this.closeTechLab());

    // Upgrade Purchase Buttons
    ['cannons', 'shields', 'magnet', 'overdrive'].forEach((key) => {
      const btn = document.getElementById(`btn-upg-${key}`);
      if (btn) {
        btn.addEventListener('click', () => {
          const lvl = saveSystem.getUpgradeLevel(key);
          const cfg = CONFIG.UPGRADES[key];
          if (lvl < cfg.maxLevel) {
            const cost = cfg.costs[lvl];
            if (saveSystem.purchaseUpgrade(key, cost)) {
              playerVessel.applyUpgrades();
              proceduralAudio.playOrbChime();
              this.renderTechLab();
              this.refreshHangarStats();
            }
          }
        });
      }
    });

    // How to Play Modal Controls
    const btnHowToPlay = document.getElementById('btn-how-to-play');
    const btnCloseHow = document.getElementById('btn-close-howtoplay');
    if (btnHowToPlay) btnHowToPlay.addEventListener('click', () => this.howtoplayModal.classList.remove('hidden'));
    if (btnCloseHow) btnCloseHow.addEventListener('click', () => this.howtoplayModal.classList.add('hidden'));

    // Audio Mixer Sliders (§5.1)
    this._bindSlider('vol-master', 'vol-master-txt', 'volMaster', () => eventBus.emit(Events.VOLUME_CHANGE));
    this._bindSlider('vol-music', 'vol-music-txt', 'volMusic', () => eventBus.emit(Events.VOLUME_CHANGE));
    this._bindSlider('vol-sfx', 'vol-sfx-txt', 'volSfx', () => eventBus.emit(Events.VOLUME_CHANGE));

    // Graphics Quality Preset Buttons (§1.4)
    const qualityBtns = document.querySelectorAll('#quality-selector .toggle-btn');
    qualityBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        qualityBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const tier = btn.getAttribute('data-quality');
        saveSystem.setSetting('qualityTier', tier);
        eventBus.emit(Events.QUALITY_CHANGE, tier);
      });
    });

    // Bloom & Particles Toggles
    const toggleBloom = document.getElementById('toggle-bloom');
    if (toggleBloom) {
      toggleBloom.checked = !!saveSystem.getSetting('bloomEnabled');
      toggleBloom.addEventListener('change', (e) => {
        saveSystem.setSetting('bloomEnabled', e.target.checked);
        eventBus.emit('TOGGLE_BLOOM', e.target.checked);
      });
    }

    const toggleParticles = document.getElementById('toggle-particles');
    if (toggleParticles) {
      toggleParticles.checked = !!saveSystem.getSetting('particlesEnabled');
      toggleParticles.addEventListener('change', (e) => {
        saveSystem.setSetting('particlesEnabled', e.target.checked);
        eventBus.emit('TOGGLE_PARTICLES', e.target.checked);
      });
    }

    // Accessibility Controls (§8)
    this._bindSlider('slider-shake', 'slider-shake-txt', 'shakeIntensity', () => eventBus.emit('SETTINGS_CHANGED'));
    const toggleMotion = document.getElementById('toggle-reduced-motion');
    if (toggleMotion) {
      toggleMotion.checked = !!saveSystem.getSetting('reducedMotion');
      toggleMotion.addEventListener('change', (e) => {
        saveSystem.setSetting('reducedMotion', e.target.checked);
        eventBus.emit('SETTINGS_CHANGED');
      });
    }

    // Escape or Spacebar Quick Start Shortcuts
    window.addEventListener('keydown', (e) => {
      if (gameState.is(GameState.MENU) && (e.code === 'Space' || e.code === 'Enter')) {
        gameState.transitionTo(GameState.PLAYING);
      } else if (gameState.is(GameState.GAMEOVER) && (e.code === 'Space' || e.code === 'Enter')) {
        gameState.transitionTo(GameState.PLAYING, { restart: true });
      }
    });
  }

  _bindSlider(id, txtId, settingKey, onChange) {
    const el = document.getElementById(id);
    const txt = document.getElementById(txtId);
    if (!el || !txt) return;

    el.value = saveSystem.getSetting(settingKey) ?? el.value;
    txt.textContent = `${el.value}%`;

    el.addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      txt.textContent = `${val}%`;
      saveSystem.setSetting(settingKey, val);
      if (onChange) onChange(val);
    });
  }

  updateHangarShip(index) {
    this.selectedShipIndex = index;
    saveSystem.set('selectedShip', index);

    const ship = CONFIG.SHIPS[index];
    playerVessel.setShip(index);
    playerVessel.setEngineColor(this.engineColor);

    if (this.shipName) this.shipName.textContent = ship.name;
    if (this.shipClass) this.shipClass.textContent = ship.className;

    if (this.statSpeed) this.statSpeed.style.width = `${ship.speed}%`;
    if (this.statSpeedVal) this.statSpeedVal.textContent = `${Math.floor(ship.speed * 4)} KM/H`;

    if (this.statAccel) this.statAccel.style.width = `${ship.accel}%`;
    if (this.statAccelVal) this.statAccelVal.textContent = `MACH ${(ship.accel / 28).toFixed(1)}`;

    if (this.statShield) this.statShield.style.width = `${ship.shield}%`;
    if (this.statShieldVal) this.statShieldVal.textContent = `${ship.shield * 10} GW`;

    if (this.statAgility) this.statAgility.style.width = `${ship.agility}%`;
    if (this.statAgilityVal) this.statAgilityVal.textContent = `${(ship.agility / 9.5).toFixed(1)} G`;

    // Update Pills
    const pills = document.querySelectorAll('.ship-pill');
    pills.forEach((p, i) => {
      if (i === index) p.classList.add('active');
      else p.classList.remove('active');
    });

    this.refreshHangarStats();
  }

  refreshHangarStats() {
    if (this.highScoreDisplay) {
      this.highScoreDisplay.textContent = saveSystem.get('highScore') || 0;
    }
    if (this.playerCredits) {
      this.playerCredits.textContent = saveSystem.get('credits') || 0;
    }
    if (this.maxSectorDisplay) {
      const maxSec = saveSystem.get('maxSector') || 1;
      this.maxSectorDisplay.textContent = `SECTOR ${maxSec}`;
    }
    if (this.flightTimeDisplay) {
      const totalSec = Math.floor(saveSystem.get('totalFlightTime') || 0);
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      this.flightTimeDisplay.textContent = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
  }

  showDebrief(result) {
    if (this.debriefRank) this.debriefRank.textContent = result.rank;
    if (this.debriefScore) this.debriefScore.textContent = result.score.toLocaleString();
    if (this.debriefDistance) this.debriefDistance.textContent = `${result.distance} KM`;
    if (this.debriefTopSpeed) this.debriefTopSpeed.textContent = `${result.topSpeed} KM/H`;
    if (this.debriefOrbs) this.debriefOrbs.textContent = result.orbs;
    if (this.debriefDrones) this.debriefDrones.textContent = result.drones;
    if (this.debriefMaxCombo) this.debriefMaxCombo.textContent = result.maxCombo;

    this.gameoverScreen.classList.remove('hidden');
  }

  openSettings() {
    this.settingsModal.classList.remove('hidden');
  }

  closeSettings() {
    this.settingsModal.classList.add('hidden');
  }

  openTechLab() {
    this.renderTechLab();
    this.techlabModal.classList.remove('hidden');
  }

  closeTechLab() {
    this.techlabModal.classList.add('hidden');
  }

  renderTechLab() {
    const credits = saveSystem.get('credits') || 0;
    if (this.techlabCredits) {
      this.techlabCredits.textContent = credits.toLocaleString();
    }

    const upgrades = ['cannons', 'shields', 'magnet', 'overdrive'];
    upgrades.forEach((key) => {
      const lvl = saveSystem.getUpgradeLevel(key);
      const cfg = CONFIG.UPGRADES[key];
      const pipsContainer = document.getElementById(`pips-${key}`);
      const btn = document.getElementById(`btn-upg-${key}`);

      // Update Pips
      if (pipsContainer) {
        const pips = pipsContainer.querySelectorAll('.pip');
        pips.forEach((p, idx) => {
          if (idx < lvl) p.classList.add('active');
          else p.classList.remove('active');
        });
      }

      // Update Button State
      if (btn) {
        if (lvl >= cfg.maxLevel) {
          btn.textContent = 'MAXED OUT';
          btn.disabled = true;
          btn.classList.add('maxed');
        } else {
          const cost = cfg.costs[lvl];
          const isUnlock = (lvl === 0);
          btn.textContent = `${isUnlock ? 'UNLOCK' : 'UPGRADE'} [${cost} CR]`;
          btn.disabled = credits < cost;
          btn.classList.remove('maxed');
        }
      }
    });
  }

  setScreen(state) {
    this.menuScreen.classList.add('hidden');
    this.pauseScreen.classList.add('hidden');
    this.gameoverScreen.classList.add('hidden');
    this.loadingScreen.classList.add('hidden');
    if (this.techlabModal) this.techlabModal.classList.add('hidden');

    if (state === GameState.MENU) {
      this.refreshHangarStats();
      this.menuScreen.classList.remove('hidden');
    } else if (state === GameState.PAUSED) {
      this.pauseScreen.classList.remove('hidden');
    }
  }
}

export const menuManager = new MenuManager();
