/**
 * CYBERDRIVE 2099 - Glassmorphic Cockpit HUD & Radar Scanner
 * GEMINI.md §6 Standard
 * - High-efficiency DOM updates: only updates text/style when values change
 * - Speedometer, Mach gauge, Overdrive Boost & Shield Matrix
 * - Combo streak multiplier with dynamic decay progress bar
 * - Threat radar scanner rendering upcoming obstacle signatures
 * - Graze popup notification
 */

import { eventBus, Events } from '../core/eventBus.js';
import { obstacleManager } from '../entities/obstacles.js';

class CockpitHUD {
  constructor() {
    this.container = document.getElementById('hud-overlay');

    // DOM Elements Cache
    this.elSector = document.getElementById('hud-sector');
    this.elScore = document.getElementById('hud-score');
    this.elCombo = document.getElementById('hud-combo');
    this.elComboBar = document.getElementById('hud-combo-bar');
    this.elSpeedDigits = document.getElementById('hud-speed-digits');
    this.elMach = document.getElementById('hud-mach-text');
    this.elDistance = document.getElementById('hud-distance');
    this.elShieldBar = document.getElementById('hud-shield-bar');
    this.elShieldVal = document.getElementById('hud-shield-val');
    this.elBoostBar = document.getElementById('hud-boost-bar');
    this.elBoostVal = document.getElementById('hud-boost-val');
    this.elRadarBlips = document.getElementById('radar-blips');
    this.elGrazePopup = document.getElementById('graze-notice');
    this.elToast = document.getElementById('hud-toast');
    this.elToastTitle = document.getElementById('hud-toast-title');
    this.elToastBody = document.getElementById('hud-toast-body');

    // Boss HUD Elements (§6)
    this.elBossHud = document.getElementById('boss-hud');
    this.elBossName = document.getElementById('boss-name-text');
    this.elBossPhase = document.getElementById('boss-phase-text');
    this.elBossLeftGen = document.getElementById('boss-left-gen-fill');
    this.elBossRightGen = document.getElementById('boss-right-gen-fill');
    this.elBossCoreFill = document.getElementById('boss-core-fill');
    this.elBossCoreVal = document.getElementById('boss-core-val');
    this.elBossWarning = document.getElementById('boss-warning-banner');
    this.elBossWarningSub = document.getElementById('boss-warning-subtitle');
    this._warningTimeout = null;

    // Dirty checking caches to prevent layout thrashing (§6)
    this._lastScore = -1;
    this._lastSpeed = -1;
    this._lastDistance = -1;
    this._lastShield = -1;
    this._lastBoost = -1;
    this._lastCombo = -1;
    this._grazeTimeout = null;
    this._toastTimeout = null;

    // Pre-allocated blip pool to prevent 60fps DOM allocations (§1.2 & §6)
    this.blipPool = [];
    if (this.elRadarBlips) {
      for (let i = 0; i < 45; i++) {
        const dot = document.createElement('div');
        dot.className = 'radar-blip';
        dot.style.display = 'none';
        this.elRadarBlips.appendChild(dot);
        this.blipPool.push(dot);
      }
    }

    this._bindEvents();
  }

  _bindEvents() {
    eventBus.on(Events.SCORE_UPDATE, (score) => {
      if (score !== this._lastScore) {
        this._lastScore = score;
        if (this.elScore) {
          this.elScore.textContent = score.toString().padStart(6, '0');
        }
      }
    });

    eventBus.on(Events.SPEED_UPDATE, (speedKmh, distKm) => {
      if (speedKmh !== this._lastSpeed) {
        this._lastSpeed = speedKmh;
        if (this.elSpeedDigits) {
          this.elSpeedDigits.textContent = speedKmh.toString().padStart(3, '0');
        }
        if (this.elMach) {
          if (speedKmh > 350) {
            this.elMach.textContent = 'HYPERDRIVE MACH 3';
            this.elMach.style.color = '#ff007f';
          } else if (speedKmh > 220) {
            this.elMach.textContent = 'SUPERSONIC MACH 1.8';
            this.elMach.style.color = '#ff9900';
          } else {
            this.elMach.textContent = 'SUBSONIC CRUISE';
            this.elMach.style.color = '#00ffff';
          }
        }
      }

      if (distKm !== this._lastDistance) {
        this._lastDistance = distKm;
        if (this.elDistance) {
          this.elDistance.textContent = distKm.toFixed(2);
        }
      }
    });

    eventBus.on(Events.SHIELD_UPDATE, (shield) => {
      const rounded = Math.round(shield);
      if (rounded !== this._lastShield) {
        this._lastShield = rounded;
        if (this.elShieldBar) {
          this.elShieldBar.style.width = `${rounded}%`;
          if (rounded < 30) {
            this.elShieldBar.style.background = 'linear-gradient(90deg, #ef4444, #f43f5e)';
          } else {
            this.elShieldBar.style.background = 'linear-gradient(90deg, #3b82f6, #00ffff)';
          }
        }
        if (this.elShieldVal) {
          this.elShieldVal.textContent = `${rounded}%`;
        }
      }
    });

    eventBus.on(Events.COMBO_UPDATE, (combo, progress) => {
      if (combo !== this._lastCombo) {
        this._lastCombo = combo;
        if (this.elCombo) {
          this.elCombo.textContent = `x${combo.toFixed(1)}`;
          this.elCombo.classList.add('glow-pulse');
        }
      }
      if (this.elComboBar) {
        this.elComboBar.style.width = `${progress * 100}%`;
      }
    });

    eventBus.on(Events.GRAZE_TRIGGER, () => {
      if (this.elGrazePopup) {
        this.elGrazePopup.classList.remove('hidden');
        if (this._grazeTimeout) clearTimeout(this._grazeTimeout);
        this._grazeTimeout = setTimeout(() => {
          this.elGrazePopup.classList.add('hidden');
        }, 800);
      }
    });

    eventBus.on(Events.SECTOR_CHANGE, (sectorNum, sectorName) => {
      if (this.elSector) {
        this.elSector.textContent = `0${sectorNum} // ${sectorName}`;
      }
      this.showToast(`SECTOR 0${sectorNum} ENTERED`, sectorName);
    });

    // Boss Encounter UI Events (§6)
    eventBus.on(Events.BOSS_SPAWN, (data) => {
      if (this.elBossHud) {
        this.elBossHud.classList.remove('hidden');
      }
      if (this.elBossName && data.name) {
        this.elBossName.textContent = data.name;
      }
      if (this.elBossPhase) {
        this.elBossPhase.textContent = 'PHASE 1 // DUAL SHIELDS';
        this.elBossPhase.style.color = '#00ffff';
      }
      this.showBossWarning('RED ALERT // DREADNOUGHT WARPING IN');
    });

    eventBus.on(Events.BOSS_UPDATE, (data) => {
      if (this.elBossLeftGen) {
        this.elBossLeftGen.style.width = `${data.leftGenPct}%`;
      }
      if (this.elBossRightGen) {
        this.elBossRightGen.style.width = `${data.rightGenPct}%`;
      }
      if (this.elBossCoreFill) {
        this.elBossCoreFill.style.width = `${data.corePct}%`;
      }
      if (this.elBossCoreVal) {
        this.elBossCoreVal.textContent = `${data.corePct}%`;
      }
      if (this.elBossPhase) {
        if (data.phase === 2) {
          this.elBossPhase.textContent = 'PHASE 2 // CORE EXPOSED (OVERDRIVE)';
          this.elBossPhase.style.color = '#ff0055';
        }
      }
    });

    eventBus.on(Events.BOSS_WARNING, (text) => {
      this.showBossWarning(text);
    });

    eventBus.on(Events.BOSS_DEFEATED, (data) => {
      if (this.elBossHud) {
        this.elBossHud.classList.add('hidden');
      }
      this.showToast('SECTOR BOSS ELIMINATED!', `+${data.scoreBonus} PTS // +${data.creditsBonus} CREDITS`);
    });
  }

  showBossWarning(subtitle) {
    if (!this.elBossWarning) return;
    if (this.elBossWarningSub && subtitle) {
      this.elBossWarningSub.textContent = subtitle;
    }
    this.elBossWarning.classList.remove('hidden');

    if (this._warningTimeout) clearTimeout(this._warningTimeout);
    this._warningTimeout = setTimeout(() => {
      this.elBossWarning.classList.add('hidden');
    }, 3200);
  }

  updateBoost(boost) {
    const rounded = Math.round(boost);
    if (rounded !== this._lastBoost) {
      this._lastBoost = rounded;
      if (this.elBoostBar) {
        this.elBoostBar.style.width = `${rounded}%`;
      }
      if (this.elBoostVal) {
        this.elBoostVal.textContent = `${rounded}%`;
      }
    }
  }

  updateRadar(playerX, playerZ) {
    if (!this.elRadarBlips || this.blipPool.length === 0) return;

    const scanRange = 160;
    let blipIdx = 0;

    for (let i = 0; i < obstacleManager.obstacles.length; i++) {
      const obs = obstacleManager.obstacles[i];
      if (!obs.active) continue;

      const dz = obs.z - playerZ; // negative = ahead
      if (dz < 0 && dz > -scanRange && blipIdx < this.blipPool.length) {
        const blip = this.blipPool[blipIdx++];
        const radarY = ((1 - Math.abs(dz) / scanRange) * 80 + 10).toFixed(1);
        const radarX = ((obs.x / 14) * 40 + 50).toFixed(1);
        blip.style.left = `${radarX}%`;
        blip.style.top = `${radarY}%`;
        blip.style.display = 'block';
      }
    }

    // Hide unused pooled blips
    while (blipIdx < this.blipPool.length) {
      this.blipPool[blipIdx++].style.display = 'none';
    }
  }

  showToast(title, body) {
    if (!this.elToast) return;
    this.elToastTitle.textContent = title;
    this.elToastBody.textContent = body;
    this.elToast.classList.remove('hidden');

    if (this._toastTimeout) clearTimeout(this._toastTimeout);
    this._toastTimeout = setTimeout(() => {
      this.elToast.classList.add('hidden');
    }, 2800);
  }

  setVisible(visible) {
    if (this.container) {
      if (visible) this.container.classList.remove('hidden');
      else {
        this.container.classList.add('hidden');
        if (this.elBossHud) this.elBossHud.classList.add('hidden');
        if (this.elBossWarning) this.elBossWarning.classList.add('hidden');
      }
    }
  }
}

export const cockpitHUD = new CockpitHUD();
