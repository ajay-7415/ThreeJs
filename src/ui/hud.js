/**
 * CYBERDRIVE 2099 - Race HUD
 * - Always shown: position, speed, boost and shield. Shown when they matter: weapon heat
 *   while firing, the EMP when it is ready, the combo while it runs, the radar in a boss fight.
 * - All messages share #hud-messages, which shows the most urgent one (see hudNotices.js)
 * - Text and styles are written only when a value changes; bars and radar dots move by transform
 */

import { eventBus, Events } from '../core/eventBus.js';
import { jumpReach } from '../systems/jumpReach.js';
import { trackSpline } from '../math/spline3d.js';
import { saveSystem } from '../core/save.js';
import { seededRng } from '../core/rng.js';
import { obstacleManager, EntityType } from '../entities/obstacles.js';
import { bossManager } from '../entities/boss.js';
import { inputSystem } from '../systems/input.js';
import { ordinal } from './debriefHeading.js';
import { HudNotices } from './hudNotices.js';

/** Seconds before a gap at which the driver is told. */
const GAP_NOTICE_S = 2;

/** Traffic this many seconds ahead brings up the dodge hint, until the player has dodged a few times. */
const DODGE_HINT_FROM_S = 0.35;
const DODGE_HINT_UNTIL_S = 1.4;
const DODGE_HINT_MIN_SHOWN_S = 0.8;
const DODGES_TO_LEARN = 3;

/** The weapon readout stays this long after the last shot. */
const WEAPON_SHOWN_MS = 2500;
/** Below this the shield is in the warning colour. */
const LOW_SHIELD = 30;
const RADAR_RANGE_M = 160;
const RADAR_SIZE_PX = 96;

/** @param {HTMLElement|null} el @param {number} percent */
function setBar(el, percent) {
  if (el) el.style.transform = `scaleX(${Math.max(0, Math.min(100, percent)) / 100})`;
}

class CockpitHUD {
  constructor() {
    this.container = document.getElementById('hud-overlay');

    // DOM Elements Cache
    this.elSector = document.getElementById('hud-sector');
    this.elSeed = document.getElementById('hud-seed');
    this.elPosition = document.getElementById('hud-position');
    this.elScore = document.getElementById('hud-score');
    this.elCombo = document.getElementById('hud-combo');
    this.elComboBar = document.getElementById('hud-combo-bar');
    this.elSpeedDigits = document.getElementById('hud-speed-digits');
    this.elSpeed = document.querySelector('.hud-center-speed');
    this.elDistance = document.getElementById('hud-distance');
    this.elShieldBar = document.getElementById('hud-shield-bar');
    this.elShieldVal = document.getElementById('hud-shield-val');
    this.elBoostBar = document.getElementById('hud-boost-bar');
    this.elBoostVal = document.getElementById('hud-boost-val');
    this.elHeatBar = document.getElementById('hud-heat-bar');
    this.elHeatVal = document.getElementById('hud-heat-val');
    this.elAmmoVal = document.getElementById('hud-ammo-val');
    this.elWeapons = document.querySelector('.weapons-gauge-group');
    this.elEmp = document.getElementById('hud-emp');
    this.elTouchEmp = document.getElementById('touch-emp-btn');
    this.elComboCard = document.querySelector('.combo-card');
    this.elShield = document.querySelector('.shield-group');
    this.elRadar = document.querySelector('.hud-radar-container');
    this.elDodge = document.getElementById('hud-dodge');
    /** @type {HTMLElement[]} */
    this.keyHints = [...document.querySelectorAll('.key-hint')];
    this.elDodgeFill = document.getElementById('hud-dodge-fill');
    this.elTouchDodge = document.getElementById('touch-dodge-btn');
    this.elCrosshair = document.getElementById('hud-crosshair');
    this.elGapWarning = document.getElementById('hud-gap-warning');
    this.elRestart = document.getElementById('hud-restart');
    this.elRestartFill = document.getElementById('hud-restart-fill');
    this.elGapSoon = document.getElementById('hud-gap-soon');
    this.elGapNow = document.getElementById('hud-gap-now');
    this.elDodgeHint = document.getElementById('hud-dodge-hint');
    this._dodges = 0;
    this._hintUntil = -1;
    this.elRadarBlips = document.getElementById('radar-blips');
    this.elHitmarker = document.getElementById('hud-hitmarker');
    this.elToast = document.getElementById('hud-toast');
    this.elToastTitle = document.getElementById('hud-toast-title');
    this.elToastBody = document.getElementById('hud-toast-body');
    this.notices = new HudNotices();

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
    this._hitmarkerTimeout = null;
    this._toastTimeout = null;
    this._weaponTimeout = null;
    this._lastAmmo = -1;
    this._lastHeat = 0;
    this._overheated = false;
    this._bossFight = false;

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
          this.elScore.textContent = score.toLocaleString('en-US');
        }
      }
    });

    eventBus.on(Events.SPEED_UPDATE, (speedKmh, distKm) => {
      if (speedKmh !== this._lastSpeed) {
        this._lastSpeed = speedKmh;
        if (this.elSpeedDigits) {
          this.elSpeedDigits.textContent = speedKmh.toString();
        }
        this.elSpeed?.classList.toggle('is-fast', speedKmh > 350);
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
        setBar(this.elShieldBar, rounded);
        this.elShield?.classList.toggle('is-low', rounded < LOW_SHIELD);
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
        }
        this.elComboCard?.classList.toggle('is-idle', combo <= 1);
      }
      setBar(this.elComboBar, progress * 100);
    });

    eventBus.on(Events.SECTOR_CHANGE, (sectorNum, sectorName) => {
      if (this.elSector) {
        this.elSector.textContent = sectorName;
      }
      this.showToast(sectorName, `SECTOR ${sectorNum}`);
    });

    // A fresh race: nothing of the last one stays on screen. (Pausing keeps a boss fight as it is.)
    eventBus.on(Events.RACE_SESSION_START, () => {
      this._setBossFight(false);
      this.elBossHud?.classList.add('hidden');
      this.elBossWarning?.classList.add('hidden');
      this.elWeapons?.classList.add('is-idle');
      this.elCrosshair?.classList.add('is-idle');
    });

    // Boss Encounter UI Events (§6)
    eventBus.on(Events.BOSS_SPAWN, (data) => {
      if (this.elBossHud) {
        this.elBossHud.classList.remove('hidden');
      }
      this._setBossFight(true);
      if (this.elBossName && data.name) {
        this.elBossName.textContent = data.name;
      }
      if (this.elBossPhase) {
        this.elBossPhase.textContent = 'DESTROY BOTH GENERATORS';
      }
      this.showBossWarning(`${data.name || 'BOSS'} AHEAD`);
    });

    eventBus.on(Events.BOSS_UPDATE, (data) => {
      setBar(this.elBossLeftGen, data.leftGenPct);
      setBar(this.elBossRightGen, data.rightGenPct);
      setBar(this.elBossCoreFill, data.corePct);
      if (this.elBossCoreVal) {
        this.elBossCoreVal.textContent = `${data.corePct}%`;
      }
      if (this.elBossPhase) {
        if (data.phase === 2) {
          this.elBossPhase.textContent = 'CORE EXPOSED';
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
      this._setBossFight(false);
      this.showToast('BOSS DEFEATED', `+${data.scoreBonus} points · +${data.creditsBonus} credits`);
    });

    // EMP Nova Capacitor Update (§4.3)
    eventBus.on(Events.EMP_UPDATE, (empVal) => {
      this.updateEmp(empVal);
    });

    // Weapon Heat & Lockdown Updates
    eventBus.on(Events.WEAPON_HEAT_UPDATE, (heat, isOverheated) => {
      const rounded = Math.round(heat);
      if (rounded === this._lastHeat && isOverheated === this._overheated) return;
      if (rounded > this._lastHeat && rounded > 0) this._showWeapons();
      this._lastHeat = rounded;
      this._overheated = isOverheated;
      setBar(this.elHeatBar, rounded);
      this.elWeapons?.classList.toggle('is-overheated', !!isOverheated);
      if (this.elHeatVal) {
        this.elHeatVal.textContent = isOverheated ? 'TOO HOT' : `${rounded}%`;
      }
    });

    // Secondary Ordnance Ammo Update
    eventBus.on(Events.SECONDARY_AMMO_UPDATE, (ammo, maxAmmo) => {
      if (this.elAmmoVal) {
        this.elAmmoVal.textContent = `${ammo}/${maxAmmo}`;
      }
      if (ammo < this._lastAmmo) this._showWeapons();
      this._lastAmmo = ammo;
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

    // Live Race Position & Overtake Counter Update
    eventBus.on(Events.RACE_POSITION_UPDATE, (pos, total) => {
      if (!this.elPosition || (pos === this._lastPos && total === this._lastTotal)) return;
      this._lastPos = pos;
      this._lastTotal = total;
      const place = document.createElement('b');
      place.textContent = String(pos);
      const suffix = document.createElement('sup');
      suffix.textContent = ordinal(pos).slice(String(pos).length);
      this.elPosition.replaceChildren(place, suffix, ` / ${total}`);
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
  }

  /** The weapon readout is on screen only around the time it is used. */
  _showWeapons() {
    this.elWeapons?.classList.remove('is-idle');
    this.elCrosshair?.classList.remove('is-idle');
    clearTimeout(this._weaponTimeout);
    this._weaponTimeout = setTimeout(() => {
      this.elWeapons?.classList.add('is-idle');
      this.elCrosshair?.classList.add('is-idle');
    }, WEAPON_SHOWN_MS);
  }

  /** @param {boolean} active */
  _setBossFight(active) {
    this._bossFight = active;
    this.elRadar?.classList.toggle('hidden', !active);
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
      setBar(this.elBoostBar, rounded);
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
      const length = zone ? zone.endS - zone.startS : 0;
      const reach = jumpReach(car.forwardVelocity);
      if (zone && saveSystem.getSetting('autoJump') !== false) step = length * 1.3 < reach ? 1 : 3; // nothing to press, only to be fast
      else if (zone) step = ahead + length < reach ? 2 : 1;
    }
    if (step === this._lastGapStep) return;
    this._lastGapStep = step;
    this.elGapWarning?.classList.toggle('hidden', step === 0);
    this.elGapWarning?.classList.toggle('is-now', step === 2);
    this.elGapSoon?.classList.toggle('hidden', step === 2);
    if (this.elGapSoon) this.elGapSoon.textContent = step === 3 ? 'GAP AHEAD: BOOST' : 'GAP AHEAD';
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
      const ready = rounded >= 100;
      this.elEmp?.classList.toggle('is-idle', !ready);
      this.elTouchEmp?.classList.toggle('is-charging', !ready);
    }
  }

  /**
   * What is ahead, while a boss is there to look for.
   * @param {number} playerX
   * @param {number} playerZ
   */
  updateRadar(playerX, playerZ) {
    if (!this._bossFight || this.blipPool.length === 0) return;
    this._blips = 0;
    if (bossManager.active) this._plot('blip-boss', bossManager.root.position.x - playerX, bossManager.root.position.z - playerZ);
    for (const o of obstacleManager.obstacles) {
      if (o.active) this._plot(o.type === EntityType.RIVAL_CAR ? 'blip-rival' : 'blip-hazard', o.x - playerX, o.z - playerZ);
    }
    for (const c of obstacleManager.collectibles) {
      if (c.active) this._plot('blip-orb', c.x - playerX, c.z - playerZ);
    }
    for (let i = this._blips; i < this.blipPool.length; i++) this.blipPool[i].style.display = 'none';
  }

  /**
   * @param {string} kind a class; each has its own shape as well as its own colour (§8)
   * @param {number} dx metres to the right of the car
   * @param {number} dz metres behind it (negative: ahead)
   */
  _plot(kind, dx, dz) {
    if (dz >= 0 || dz <= -RADAR_RANGE_M || this._blips >= this.blipPool.length) return;
    const blip = this.blipPool[this._blips++];
    const x = Math.max(0.08, Math.min(0.92, dx / 37.5 + 0.5)) * RADAR_SIZE_PX;
    const y = Math.max(0.08, Math.min(0.92, (1 + dz / RADAR_RANGE_M) * 0.8 + 0.1)) * RADAR_SIZE_PX;
    if (blip.dataset.kind !== kind) {
      blip.dataset.kind = kind;
      blip.className = `radar-blip ${kind}`;
    }
    blip.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    blip.style.display = 'block';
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
          this.elSeed.textContent = seededRng.seedString;
        }
      } else {
        this.container.classList.add('hidden');
      }
    }
  }
}

export const cockpitHUD = new CockpitHUD();
