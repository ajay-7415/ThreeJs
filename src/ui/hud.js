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
import { jumpReach } from '../systems/jumpReach.js';
import { trackSpline } from '../math/spline3d.js';
import { saveSystem } from '../core/save.js';
import { seededRng } from '../core/rng.js';
import { obstacleManager, EntityType } from '../entities/obstacles.js';
import { bossManager } from '../entities/boss.js';
import { inputSystem } from '../systems/input.js';

/** Seconds before a gap at which the driver is told. */
const GAP_NOTICE_S = 2;

/** Traffic this many seconds ahead brings up the dodge hint, until the player has dodged a few times. */
const DODGE_HINT_FROM_S = 0.35;
const DODGE_HINT_UNTIL_S = 1.4;
const DODGE_HINT_MIN_SHOWN_S = 0.8;
const DODGES_TO_LEARN = 3;

class CockpitHUD {
  constructor() {
    this.container = document.getElementById('hud-overlay');

    // DOM Elements Cache
    this.elSector = document.getElementById('hud-sector');
    this.elSeed = document.getElementById('hud-seed');
    this.elPosition = document.getElementById('hud-position');
    this.elOvertakes = document.getElementById('hud-overtakes');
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
    this.elEmpBar = document.getElementById('hud-emp-bar');
    this.elEmpVal = document.getElementById('hud-emp-val');
    this.elHeatBar = document.getElementById('hud-heat-bar');
    this.elHeatVal = document.getElementById('hud-heat-val');
    this.elAmmoVal = document.getElementById('hud-ammo-val');
    this.elDodge = document.getElementById('hud-dodge');
    /** @type {HTMLElement[]} */
    this.keyHints = [...document.querySelectorAll('.key-hint')];
    this.elDodgeFill = document.getElementById('hud-dodge-fill');
    this.elTouchDodge = document.getElementById('touch-dodge-btn');
    this.elCrosshair = document.getElementById('hud-crosshair');
    this.elRouteBanner = document.getElementById('hud-route-banner');
    this.elGapWarning = document.getElementById('hud-gap-warning');
    this.elRestart = document.getElementById('hud-restart');
    this.elRestartFill = document.getElementById('hud-restart-fill');
    this.elGapSoon = document.getElementById('hud-gap-soon');
    this.elGapNow = document.getElementById('hud-gap-now');
    this.elDodgeHint = document.getElementById('hud-dodge-hint');
    this._dodges = 0;
    this._hintUntil = -1;
    this.elRadarBlips = document.getElementById('radar-blips');
    this.elGrazePopup = document.getElementById('graze-notice');
    this.elHitmarker = document.getElementById('hud-hitmarker');
    this.elFloatingLayer = document.getElementById('hud-floating-layer');
    this.elToast = document.getElementById('hud-toast');
    this.elToastTitle = document.getElementById('hud-toast-title');
    this.elToastBody = document.getElementById('hud-toast-body');
    this.elAchToast = document.getElementById('hud-achievement-toast');
    this.elAchTitle = document.getElementById('ach-toast-title');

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
    this._lastEmp = -1;
    this._lastDodge = -1;
    this._lastCombo = -1;
    this._grazeTimeout = null;
    this._hitmarkerTimeout = null;
    this._toastTimeout = null;
    this._achTimeout = null;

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

    // Pre-allocated floating combat text pool (§1.2 & §3.3)
    this.floatingPool = [];
    this.floatingCursor = 0;
    if (this.elFloatingLayer) {
      for (let i = 0; i < 8; i++) {
        const item = document.createElement('div');
        item.className = 'floating-combat-text hidden';
        this.elFloatingLayer.appendChild(item);
        this.floatingPool.push({ el: item, timer: null });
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
            this.elMach.textContent = 'NITROUS OVERDRIVE';
            this.elMach.style.color = '#ff007f';
          } else if (speedKmh > 220) {
            this.elMach.textContent = 'REDLINE TURBO';
            this.elMach.style.color = '#ff9900';
          } else {
            this.elMach.textContent = 'STREET CRUISE';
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
      this.showBossWarning(`RED ALERT // ${data.name || 'BOSS'} WARPING IN`);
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

    // EMP Nova Capacitor Update (§4.3)
    eventBus.on(Events.EMP_UPDATE, (empVal) => {
      this.updateEmp(empVal);
    });

    // Weapon Heat & Lockdown Updates
    eventBus.on(Events.WEAPON_HEAT_UPDATE, (heat, isOverheated) => {
      if (this.elHeatBar) {
        this.elHeatBar.style.width = `${Math.min(100, Math.round(heat))}%`;
        if (isOverheated) {
          this.elHeatBar.classList.add('overheated');
        } else {
          this.elHeatBar.classList.remove('overheated');
        }
      }
      if (this.elHeatVal) {
        this.elHeatVal.textContent = isOverheated ? 'LOCKDOWN' : `${Math.round(heat)}%`;
      }
    });

    // Secondary Ordnance Ammo Update
    eventBus.on(Events.SECONDARY_AMMO_UPDATE, (ammo, maxAmmo) => {
      if (this.elAmmoVal) {
        this.elAmmoVal.textContent = `${ammo} / ${maxAmmo}`;
      }
    });

    // Target Lock-On Reticle Status
    eventBus.on(Events.TARGET_LOCK_UPDATE, (locked) => {
      if (this.elCrosshair) {
        if (locked) {
          this.elCrosshair.classList.add('target-locked');
        } else {
          this.elCrosshair.classList.remove('target-locked');
        }
      }
    });

    eventBus.on(Events.DODGE_START, () => {
      if (++this._dodges === DODGES_TO_LEARN && !saveSystem.getSetting('dodgeLearned')) saveSystem.setSetting('dodgeLearned', true);
    });

    // Track Split Route Notice
    // (track/trackFeatures.js emits the running count of upper-skyway entries)
    eventBus.on(Events.SPLIT_ROUTE_ENTER, () => {
      if (this.elRouteBanner) {
        this.elRouteBanner.textContent = 'ROUTE // UPPER SKYWAY EXPRESS';
        this.elRouteBanner.classList.remove('hidden');
        setTimeout(() => {
          if (this.elRouteBanner) this.elRouteBanner.classList.add('hidden');
        }, 2500);
      }
    });

    // Live Race Position & Overtake Counter Update
    eventBus.on(Events.RACE_POSITION_UPDATE, (pos, total, overtakes) => {
      if (this.elPosition) {
        const suffix = pos === 1 ? 'st' : (pos === 2 ? 'nd' : (pos === 3 ? 'rd' : 'th'));
        this.elPosition.textContent = `${pos}${suffix} / ${total}`;
        this.elPosition.style.color = pos === 1 ? '#00ff66' : (pos <= 3 ? '#ff9900' : '#00ffff');
      }
      if (this.elOvertakes) {
        this.elOvertakes.textContent = `${overtakes} OVERTAKES`;
      }
    });

    // Hit Marker Reticle Flash (§3.3)
    eventBus.on(Events.HIT_MARKER, () => {
      if (this.elHitmarker) {
        this.elHitmarker.classList.remove('hidden');
        if (this._hitmarkerTimeout) clearTimeout(this._hitmarkerTimeout);
        this._hitmarkerTimeout = setTimeout(() => {
          this.elHitmarker.classList.add('hidden');
        }, 140);
      }
    });

    // Pooled Floating Combat Text (§1.2 & §3.3)
    eventBus.on(Events.FLOATING_TEXT, (text, colorHex) => {
      if (this.floatingPool.length === 0) return;
      const slot = this.floatingPool[this.floatingCursor];
      this.floatingCursor = (this.floatingCursor + 1) % this.floatingPool.length;

      if (slot.timer) clearTimeout(slot.timer);
      slot.el.textContent = text;
      slot.el.style.color = colorHex || '#00ffff';
      slot.el.style.textShadow = `0 0 10px ${colorHex || '#00ffff'}`;
      slot.el.classList.remove('hidden');
      // Re-trigger CSS animation cleanly
      slot.el.style.animation = 'none';
      void slot.el.offsetWidth;
      slot.el.style.animation = '';

      slot.timer = setTimeout(() => {
        slot.el.classList.add('hidden');
      }, 750);
    });

    // Achievement Medal Toast (§6)
    eventBus.on(Events.ACHIEVEMENT_UNLOCKED, (ach) => {
      if (!this.elAchToast) return;
      if (this.elAchTitle) {
        this.elAchTitle.textContent = `${ach.title} (+${ach.reward} CR)`;
      }
      this.elAchToast.classList.remove('hidden');
      if (this._achTimeout) clearTimeout(this._achTimeout);
      this._achTimeout = setTimeout(() => {
        this.elAchToast.classList.add('hidden');
      }, 3600);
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

  /** @param {number} progress 0 not held .. 1 restarts */
  updateRestart(progress) {
    const step = Math.floor(progress * 20);
    if (step === this._lastRestart) return;
    this._lastRestart = step;
    this.elRestart?.classList.toggle('hidden', step === 0);
    if (this.elRestartFill) this.elRestartFill.style.transform = `scaleX(${step / 20})`;
  }

  /** @param {number} charge 0 just used .. 1 ready */
  updateDodge(charge) {
    const step = Math.floor(charge * 20);
    if (step === this._lastDodge) return;
    this._lastDodge = step;
    const ready = step >= 20;
    if (this.elDodgeFill) this.elDodgeFill.style.transform = `scaleX(${step / 20})`;
    this.elDodge?.classList.toggle('is-ready', ready);
    this.elTouchDodge?.classList.toggle('is-charging', !ready);
  }

  /**
   * Announce a gap in the road in time to react. Only when a jump will clear it, ask for one.
   * @param {import('../systems/vehiclePhysics.js').VehiclePhysics} car
   */
  updateGapWarning(car) {
    let step = 0;
    const speed = Math.max(car.forwardVelocity, 30);
    if (!car.isAirborne) {
      const zone = trackSpline.featureAhead('gap', car.s, speed * GAP_NOTICE_S);
      const L = trackSpline.lapLength;
      const ahead = zone ? (((zone.startS - car.s) % L) + L) % L : Infinity;
      if (zone) step = ahead + zone.endS - zone.startS < jumpReach(car.forwardVelocity) ? 2 : 1;
    }
    if (step === this._lastGapStep) return;
    this._lastGapStep = step;
    this.elGapWarning?.classList.toggle('hidden', step === 0);
    this.elGapWarning?.classList.toggle('is-now', step === 2);
    this.elGapSoon?.classList.toggle('hidden', step === 2);
    this.elGapNow?.classList.toggle('hidden', step !== 2);
  }

  /**
   * Teach the dodge when it is useful: traffic straight ahead, for players who have not used it yet.
   * @param {import('../systems/vehiclePhysics.js').VehiclePhysics} car
   * @param {{ x: number, z: number }} position
   */
  updateDodgeHint(car, position) {
    if (!this.elDodgeHint) return;
    let show = false;
    if (!saveSystem.getSetting('dodgeLearned') && !this._lastGapStep) {
      if (car.simTime < this._hintUntil - DODGE_HINT_MIN_SHOWN_S) this._hintUntil = -1; // a new run
      const list = obstacleManager.obstacles;
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (!o.active || Math.abs(o.x - position.x) > 2.5) continue;
        const closing = Math.max(10, car.forwardVelocity - (o.forwardSpeed || 0));
        const seconds = (position.z - o.z) / closing;
        if (seconds > DODGE_HINT_FROM_S && seconds < DODGE_HINT_UNTIL_S) this._hintUntil = car.simTime + DODGE_HINT_MIN_SHOWN_S;
      }
      show = car.simTime < this._hintUntil;
    }
    if (show === this._hintShown) return;
    this._hintShown = show;
    this.elDodgeHint.classList.toggle('hidden', !show);
  }

  /** Show the keys the player has bound. */
  refreshKeyHints() {
    for (const hint of this.keyHints) hint.textContent = ` [${inputSystem.getKeyLabel(inputSystem.bindings[hint.dataset.key])}]`;
  }

  updateEmp(emp) {
    const rounded = Math.round(emp);
    if (rounded !== this._lastEmp) {
      this._lastEmp = rounded;
      if (this.elEmpBar) {
        this.elEmpBar.style.width = `${rounded}%`;
        if (rounded >= 100) {
          this.elEmpBar.classList.add('emp-ready');
        } else {
          this.elEmpBar.classList.remove('emp-ready');
        }
      }
      if (this.elEmpVal) {
        this.elEmpVal.textContent = rounded >= 100 ? 'READY' : `${rounded}%`;
      }
    }
  }

  updateRadar(playerX, playerZ) {
    if (!this.elRadarBlips || this.blipPool.length === 0) return;

    const scanRange = 160;
    let blipIdx = 0;

    // 1. Plot Mega Boss Flagship signature if active
    if (bossManager.active && blipIdx < this.blipPool.length) {
      const dz = bossManager.root.position.z - playerZ;
      if (dz < 0 && dz > -scanRange) {
        const blip = this.blipPool[blipIdx++];
        const relX = bossManager.root.position.x - playerX;
        const radarY = Math.max(8, Math.min(92, (1 - Math.abs(dz) / scanRange) * 80 + 10)).toFixed(1);
        const radarX = Math.max(8, Math.min(92, (relX / 16) * 40 + 50)).toFixed(1);
        blip.className = 'radar-blip blip-boss';
        blip.style.left = `${radarX}%`;
        blip.style.top = `${radarY}%`;
        blip.style.display = 'block';
      }
    }

    // 2. Plot Obstacles & Collectibles with Colorblind-Safe Shape Coding (§6 & §8)
    for (let i = 0; i < obstacleManager.obstacles.length; i++) {
      const obs = obstacleManager.obstacles[i];
      if (!obs.active) continue;

      const dz = obs.z - playerZ; // negative = ahead
      if (dz < 0 && dz > -scanRange && blipIdx < this.blipPool.length) {
        const blip = this.blipPool[blipIdx++];
        const relX = obs.x - playerX;
        const radarY = Math.max(8, Math.min(92, (1 - Math.abs(dz) / scanRange) * 80 + 10)).toFixed(1);
        const radarX = Math.max(8, Math.min(92, (relX / 15) * 40 + 50)).toFixed(1);
        blip.className = obs.type === EntityType.RIVAL_CAR
          ? 'radar-blip blip-rival'
          : 'radar-blip blip-hazard';
        blip.style.left = `${radarX}%`;
        blip.style.top = `${radarY}%`;
        blip.style.display = 'block';
      }
    }

    for (let i = 0; i < obstacleManager.collectibles.length; i++) {
      const col = obstacleManager.collectibles[i];
      if (!col.active) continue;

      const dz = col.z - playerZ;
      if (dz < 0 && dz > -scanRange && blipIdx < this.blipPool.length) {
        const blip = this.blipPool[blipIdx++];
        const relX = col.x - playerX;
        const radarY = Math.max(8, Math.min(92, (1 - Math.abs(dz) / scanRange) * 80 + 10)).toFixed(1);
        const radarX = Math.max(8, Math.min(92, (relX / 15) * 40 + 50)).toFixed(1);
        blip.className = 'radar-blip blip-orb';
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
      if (visible) {
        this.container.classList.remove('hidden');
        if (this.elSeed) {
          this.elSeed.textContent = `SEED: ${seededRng.seedString}`;
        }
      } else {
        this.container.classList.add('hidden');
        if (this.elBossHud) this.elBossHud.classList.add('hidden');
        if (this.elBossWarning) this.elBossWarning.classList.add('hidden');
      }
    }
  }
}

export const cockpitHUD = new CockpitHUD();
