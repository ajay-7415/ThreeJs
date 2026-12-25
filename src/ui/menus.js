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
import { seededRng } from '../core/rng.js';
import { playerVessel } from '../entities/player.js';
import { proceduralAudio } from '../audio/synthAudio.js';
import { inputSystem } from '../systems/input.js';
import { TelemetryCharts } from './telemetryCharts.js';
import { garageUI } from './garageUI.js';
import { ShipLockPanel } from './shipLockPanel.js';
import { renderEngine } from '../graphics/renderer.js';
import { refreshGuideKeys } from './controlsHint.js';
import { cockpitHUD } from './hud.js';
import { MenuFocus } from './menuFocus.js';
import { MenuGamepad } from './menuGamepad.js';
import { recordBadge, debriefHeading, ordinal } from './debriefHeading.js';


class MenuManager {
  constructor() {
    // Screens
    this.menuScreen = document.getElementById('menu-screen');
    this.pauseScreen = document.getElementById('pause-screen');
    this.gameoverScreen = document.getElementById('gameover-screen');
    this.settingsModal = document.getElementById('settings-modal');
    this.howtoplayModal = document.getElementById('howtoplay-modal');
    this.techlabModal = document.getElementById('techlab-modal');
    this.achievementsModal = document.getElementById('achievements-modal');
    this.achievementsGrid = document.getElementById('achievements-grid');
    this.loadingScreen = document.getElementById('loading-screen');
    this.techlabCredits = document.getElementById('techlab-credits');
    this.seedInput = document.getElementById('input-run-seed');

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
    this.debriefTitle = document.getElementById('debrief-title');
    this.debriefSubtitle = document.getElementById('debrief-subtitle');
    this.debriefNewRecord = document.getElementById('debrief-new-record');
    this.debriefMedals = document.getElementById('debrief-medals');
    this.debriefScore = document.getElementById('debrief-score');
    this.debriefDistance = document.getElementById('debrief-distance');
    this.debriefTopSpeed = document.getElementById('debrief-topspeed');
    this.debriefOrbs = document.getElementById('debrief-orbs');
    this.debriefOvertakes = document.getElementById('debrief-overtakes');
    this.debriefDrones = document.getElementById('debrief-drones');
    this.debriefMaxCombo = document.getElementById('debrief-maxcombo');
    this.debriefCredits = document.getElementById('debrief-credits');
    this.telemetryCanvas = document.getElementById('telemetry-canvas');
    this.telemetryCharts = new TelemetryCharts(this.telemetryCanvas);

    this.selectedShipIndex = saveSystem.get('selectedShip') || 0;
    // Last car the player owns: races always run in an owned car (career gating).
    this.ownedShipIndex = saveSystem.isShipUnlocked(this.selectedShipIndex) ? this.selectedShipIndex : 0;
    // The garage and the hangar dots edit the same colour; the loadout holds the last choice.
    this.engineColor = saveSystem.getLoadout().neonColor || saveSystem.get('engineColor') || '#00ffff';

    this.shipLock = new ShipLockPanel({
      doc: document,
      save: saveSystem,
      onPurchased: (index) => {
        proceduralAudio.playUiClick?.();
        this.updateHangarShip(index, { keepStatus: true });
      }
    }).mount(this.shipClass);
    // Leaving the hangar (race, career hub) while previewing a locked car
    // puts the player back in their last owned car.
    gameState.onExit(GameState.MENU, () => {
      if (!saveSystem.isShipUnlocked(this.selectedShipIndex)) this.updateHangarShip(this.ownedShipIndex);
    });

    this._bindUI();
    this.menuFocus = new MenuFocus().init();
    this.menuGamepad = new MenuGamepad().init();
    this.updateHangarShip(this.selectedShipIndex);
    this.refreshKeybindButtons();
  }

  _bindUI() {
    // 1. Launch Mission
    const btnLaunch = document.getElementById('btn-launch');
    const launchFlight = (e) => {
      if (e) e.stopPropagation();
      this.tryLaunch();
    };
    if (btnLaunch) {
      btnLaunch.addEventListener('click', launchFlight);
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
    document.querySelectorAll('.color-dot').forEach((dot) => {
      dot.addEventListener('click', () => {
        const color = dot.getAttribute('data-color');
        saveSystem.set('engineColor', color);
        playerVessel.setEngineColor(color);
        this._syncEngineColor();
      });
    });

    // Without WebGL the engine stops before it connects this button (see GameEngine.start).
    document.getElementById('btn-recover')?.addEventListener('click', () => {
      if (!renderEngine.renderer) renderEngine.recoverContext();
    });

    // 3. Pause Screen & Fullscreen Controls
    document.getElementById('btn-race-pause')?.addEventListener('click', () => {
      if (gameState.is(GameState.PLAYING)) eventBus.emit(Events.TOGGLE_PAUSE);
    });
    const btnResume = document.getElementById('btn-resume');
    const btnRestart = document.getElementById('btn-restart');
    const btnQuitHangar = document.getElementById('btn-quit-hangar');
    const btnPauseSettings = document.getElementById('btn-pause-settings');
    const btnFullscreen = document.getElementById('btn-fullscreen');
    const btnPauseFullscreen = document.getElementById('btn-pause-fullscreen');

    if (btnResume) btnResume.addEventListener('click', () => gameState.transitionTo(GameState.PLAYING));
    if (btnRestart) btnRestart.addEventListener('click', () => gameState.transitionTo(GameState.PLAYING, { restart: true }));
    if (btnQuitHangar) btnQuitHangar.addEventListener('click', () => gameState.transitionTo(GameState.MENU));
    if (btnPauseSettings) btnPauseSettings.addEventListener('click', () => this.openSettings());
    if (btnFullscreen) btnFullscreen.addEventListener('click', () => this.toggleFullscreen());
    if (btnPauseFullscreen) btnPauseFullscreen.addEventListener('click', () => this.toggleFullscreen());

    // Deterministic Seed Replay Input (§4.3 & §9)
    if (this.seedInput) {
      this.seedInput.addEventListener('input', (e) => {
        seededRng.setLockedSeed(e.target.value);
      });
    }

    // Achievements / Pilot Medals Modal Controls (§6)
    const btnAchievements = document.getElementById('btn-achievements');
    const btnCloseAchievements = document.getElementById('btn-close-achievements');
    if (btnAchievements) btnAchievements.addEventListener('click', () => this.openAchievements());
    if (btnCloseAchievements) btnCloseAchievements.addEventListener('click', () => this.closeAchievements());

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
    for (const btn of [btnHowToPlay, document.getElementById('btn-pause-controls')]) {
      btn?.addEventListener('click', () => this.howtoplayModal.classList.remove('hidden'));
    }
    if (btnCloseHow) btnCloseHow.addEventListener('click', () => this.howtoplayModal.classList.add('hidden'));

    // Audio Mixer Sliders (§5.1)
    this._bindSlider('vol-master', 'vol-master-txt', 'volMaster', () => eventBus.emit(Events.VOLUME_CHANGE));
    this._bindSlider('vol-music', 'vol-music-txt', 'volMusic', () => eventBus.emit(Events.VOLUME_CHANGE));
    this._bindSlider('vol-sfx', 'vol-sfx-txt', 'volSfx', () => eventBus.emit(Events.VOLUME_CHANGE));

    // Graphics Quality Preset Buttons (§1.4)
    const qualityBtns = document.querySelectorAll('#quality-selector .toggle-btn');
    const markQuality = (tier) => qualityBtns.forEach((b) => {
      const selected = b.getAttribute('data-quality') === tier;
      b.classList.toggle('active', selected);
      b.setAttribute('aria-pressed', String(selected));
    });
    markQuality(saveSystem.getSetting('qualityTier') || 'high');
    qualityBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tier = btn.getAttribute('data-quality');
        markQuality(tier);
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
        eventBus.emit(Events.TOGGLE_BLOOM, e.target.checked);
      });
    }

    const toggleParticles = document.getElementById('toggle-particles');
    if (toggleParticles) {
      toggleParticles.checked = !!saveSystem.getSetting('particlesEnabled');
      toggleParticles.addEventListener('change', (e) => {
        saveSystem.setSetting('particlesEnabled', e.target.checked);
        eventBus.emit(Events.TOGGLE_PARTICLES, e.target.checked);
      });
    }

    // Accessibility Controls (§8)
    this._bindSlider('slider-shake', 'slider-shake-txt', 'shakeIntensity', () => eventBus.emit('SETTINGS_CHANGED'));
    this._bindSlider('slider-fov', 'slider-fov-txt', 'baseFov', () => eventBus.emit('SETTINGS_CHANGED'), '°');

    const toggleMotion = document.getElementById('toggle-reduced-motion');
    if (toggleMotion) {
      toggleMotion.checked = saveSystem.getSetting('steadyCamera') !== false;
      const shake = document.getElementById('slider-shake');
      if (shake) shake.disabled = toggleMotion.checked;
      toggleMotion.addEventListener('change', (e) => {
        saveSystem.setSetting('steadyCamera', e.target.checked);
        if (shake) shake.disabled = e.target.checked;
        eventBus.emit('SETTINGS_CHANGED', { reducedMotion: e.target.checked });
      });
    }

    const toggleAutoJump = document.getElementById('toggle-auto-jump');
    if (toggleAutoJump) {
      toggleAutoJump.checked = saveSystem.getSetting('autoJump') !== false;
      toggleAutoJump.addEventListener('change', (e) => saveSystem.setSetting('autoJump', e.target.checked));
    }

    // Colorblind Palette Filter (§8)
    const selectColorblind = document.getElementById('select-colorblind');
    const savedCb = saveSystem.getSetting('colorblindMode') || 'none';
    document.body.dataset.colorblind = savedCb;
    if (selectColorblind) {
      selectColorblind.value = savedCb;
      selectColorblind.addEventListener('change', (e) => {
        const mode = e.target.value;
        saveSystem.setSetting('colorblindMode', mode);
        document.body.dataset.colorblind = mode;
      });
    }

    // Remappable Keybinding Controls (§4.4 & §8)
    const rebindBtns = document.querySelectorAll('.rebind-btn');
    rebindBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-rebind');
        rebindBtns.forEach((b) => b.classList.remove('listening'));
        btn.classList.add('listening');
        btn.textContent = 'PRESS KEY...';
        btn.setAttribute('aria-label', 'Press the new key, or Escape to cancel');
        inputSystem.listenForNextKey(action, () => {
          btn.classList.remove('listening');
          this.refreshKeybindButtons();
          proceduralAudio.playUiClick();
        });
      });
    });

    const btnResetKeys = document.getElementById('btn-reset-keys');
    if (btnResetKeys) {
      btnResetKeys.addEventListener('click', () => {
        inputSystem.resetBindings();
        this.refreshKeybindButtons();
        proceduralAudio.playUiClick();
      });
    }

    // Subtle UI Click Audio Feedback
    document.querySelectorAll('.cyber-btn, .ship-pill, .color-dot, .toggle-btn').forEach((el) => {
      el.addEventListener('click', () => {
        proceduralAudio.playUiClick();
      });
    });

    // Escape or Spacebar Quick Start Shortcuts
    window.addEventListener('keydown', (e) => {
      if (document.activeElement === this.seedInput || inputSystem.listeningForAction) return;
      if (garageUI.modal && !garageUI.modal.classList.contains('hidden')) {
        if (e.code === 'Escape') garageUI.close();
        return;
      }
      const modalOpen =
        (this.settingsModal && !this.settingsModal.classList.contains('hidden')) ||
        (this.techlabModal && !this.techlabModal.classList.contains('hidden')) ||
        (this.howtoplayModal && !this.howtoplayModal.classList.contains('hidden')) ||
        (this.achievementsModal && !this.achievementsModal.classList.contains('hidden'));
      if (modalOpen) {
        if (e.code === 'Escape') {
          this.closeSettings();
          this.closeTechLab();
          this.closeAchievements();
          if (this.howtoplayModal) this.howtoplayModal.classList.add('hidden');
        }
        return;
      }

      if (e.repeat) return; // boost is still held from the race: that is not a choice made here
      if (e.target?.closest?.('button, select, input, textarea')) return;
      if (gameState.is(GameState.MENU) && (e.code === 'Space' || e.code === 'Enter')) {
        this.tryLaunch();
      } else if (gameState.is(GameState.GAMEOVER) && (e.code === 'Space' || e.code === 'Enter')) {
        gameState.transitionTo(GameState.PLAYING, { restart: true });
      }
    });
  }

  _bindSlider(id, txtId, settingKey, onChange, unit = '%') {
    const el = document.getElementById(id);
    const txt = document.getElementById(txtId);
    if (!el || !txt) return;

    el.value = saveSystem.getSetting(settingKey) ?? el.value;
    txt.textContent = `${el.value}${unit}`;

    el.addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      txt.textContent = `${val}${unit}`;
      saveSystem.setSetting(settingKey, val);
      if (onChange) onChange(val);
    });
  }

  refreshKeybindButtons() {
    refreshGuideKeys();
    const rebindBtns = document.querySelectorAll('.rebind-btn');
    rebindBtns.forEach((btn) => {
      const action = btn.getAttribute('data-rebind');
      const codes = inputSystem.keybinds[action];
      if (codes && codes.length > 0) {
        btn.textContent = inputSystem.getKeyLabel(codes[0]);
        const name = btn.closest('.rebind-item')?.querySelector('span')?.textContent;
        if (name) btn.setAttribute('aria-label', `${name}: ${btn.textContent}. Change key`);
      }
    });
  }

  toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  /** Launch from the hangar, unless the previewed car is locked. */
  tryLaunch() {
    if (!saveSystem.isShipUnlocked(this.selectedShipIndex)) {
      this.shipLock.announceLocked();
      return false;
    }
    gameState.transitionTo(GameState.PLAYING);
    return true;
  }

  /** Pick up the colour last chosen here or in the garage, and mark its dot. */
  _syncEngineColor() {
    this.engineColor = saveSystem.getLoadout().neonColor || this.engineColor;
    document.querySelectorAll('.color-dot').forEach((dot) => {
      const selected = dot.getAttribute('data-color')?.toLowerCase() === this.engineColor.toLowerCase();
      dot.classList.toggle('active', selected);
      dot.setAttribute('aria-pressed', String(selected));
    });
  }

  /**
   * Preview a car. Locked cars can be previewed but are not saved as the
   * selected car; the lock panel shows why and offers BUY.
   * @param {number} index
   * @param {{ keepStatus?: boolean }} [opts]
   */
  updateHangarShip(index, opts = {}) {
    this.selectedShipIndex = index;
    const owned = saveSystem.isShipUnlocked(index);
    if (owned) {
      this.ownedShipIndex = index;
      saveSystem.set('selectedShip', index);
    }
    if (this.shipLock) this.shipLock.show(index, opts);

    const ship = CONFIG.SHIPS[index];
    this._syncEngineColor();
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
      const locked = !saveSystem.isShipUnlocked(i);
      p.classList.toggle('locked', locked);
      const label = CONFIG.SHIPS[i] ? CONFIG.SHIPS[i].name : p.textContent;
      p.setAttribute('aria-label', locked ? `${label} (locked)` : label);
      p.setAttribute('aria-pressed', i === index ? 'true' : 'false');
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

  /**
   * @param {object} result progression run summary
   * @param {object|null} [raceResult] raceSession snapshot for lap races
   */
  showDebrief(result, raceResult = null) {
    const heading = debriefHeading(raceResult);
    if (this.debriefTitle) {
      this.debriefTitle.textContent = heading.title;
      this.debriefTitle.classList.toggle('alert', heading.alert);
    }
    if (this.debriefSubtitle) this.debriefSubtitle.textContent = heading.subtitle;
    if (this.debriefRank) this.debriefRank.textContent = result.rank;
    if (this.debriefNewRecord) {
      const badge = recordBadge(result, raceResult);
      this.debriefNewRecord.textContent = badge;
      this.debriefNewRecord.classList.toggle('hidden', !badge);
    }
    if (this.debriefScore) this.debriefScore.textContent = result.score.toLocaleString();
    if (this.debriefDistance) this.debriefDistance.textContent = `${result.distance} KM`;
    if (this.debriefTopSpeed) this.debriefTopSpeed.textContent = `${result.topSpeed} KM/H`;
    if (this.debriefOrbs) this.debriefOrbs.textContent = result.orbs;
    if (this.debriefOvertakes) {
      const pos = result.racePosition || 12;
      this.debriefOvertakes.textContent = `${result.overtakes || 0} (${ordinal(pos)})`;
    }
    if (this.debriefDrones) this.debriefDrones.textContent = result.drones;
    if (this.debriefMaxCombo) this.debriefMaxCombo.textContent = result.maxCombo;
    if (this.debriefCredits) this.debriefCredits.textContent = `+${result.creditsEarned || 0} CR`;

    if (this.debriefMedals) {
      const medals = cockpitHUD.notices.earned;
      this.debriefMedals.textContent = `New medals: ${medals.map((m) => `${m.title} +${m.reward} CR`).join(' · ')}`;
      this.debriefMedals.classList.toggle('hidden', medals.length === 0);
    }

    this.gameoverScreen.classList.remove('hidden');

    // after unhiding, so the chart can measure its box
    if (this.telemetryCanvas) {
      this.telemetryCharts.setCanvas(this.telemetryCanvas);
      this.telemetryCharts.render(680, 130);
    }
  }

  openAchievements() {
    this.renderAchievements();
    if (this.achievementsModal) this.achievementsModal.classList.remove('hidden');
  }

  closeAchievements() {
    if (this.achievementsModal) this.achievementsModal.classList.add('hidden');
  }

  renderAchievements() {
    if (!this.achievementsGrid || !CONFIG.ACHIEVEMENTS) return;
    this.achievementsGrid.innerHTML = '';

    CONFIG.ACHIEVEMENTS.forEach((ach) => {
      const unlocked = saveSystem.isAchievementUnlocked(ach.id);
      const card = document.createElement('div');
      card.className = `upgrade-card glass-hud achievement-card ${unlocked ? 'unlocked' : 'locked'}`;
      card.innerHTML = `
        <div class="ach-card-top">
          <div class="upg-icon">${ach.icon}</div>
          <span class="ach-status-badge ${unlocked ? 'unlocked' : ''}">${unlocked ? 'UNLOCKED' : `+${ach.reward} CR`}</span>
        </div>
        <div class="upg-info">
          <div class="upg-title">${ach.title}</div>
          <div class="upg-desc">${ach.desc}</div>
        </div>
      `;
      this.achievementsGrid.appendChild(card);
    });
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
    if (this.achievementsModal) this.achievementsModal.classList.add('hidden');

    if (state === GameState.MENU) {
      this.refreshHangarStats();
      this.menuScreen.classList.remove('hidden');
    } else if (state === GameState.PAUSED) {
      this.pauseScreen.classList.remove('hidden');
    }
  }
}

export const menuManager = new MenuManager();
