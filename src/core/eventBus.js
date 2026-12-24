/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Zero-Allocation Event Bus & Telemetry Dispatcher
 * - Zero per-emit heap allocations (classic indexed loops, no spread/closures in hot path)
 * - Priority-ordered listener queues, one-shot listeners, and wildcard diagnostics
 * - Fixed-capacity ring-buffer event history for deterministic replay & telemetry debugging
 * - Comprehensive strongly-typed event dictionary covering Grand Prix, Weapons, Spline Physics,
 *   Airborne Stunts, 4 Mega-Bosses, Cyber-Augment Drafting, Radio Comms, and Photo Mode
 */

const HISTORY_CAPACITY = 128;

export class EventBus {
  constructor() {
    /** @type {Map<string, Array<{fn: Function, priority: number, once: boolean, ctx: any, removed: boolean}>>} */
    this.events = new Map();

    /** @type {Array<Function>} */
    this.wildcardListeners = [];

    // Pre-allocated ring buffer for recent event telemetry (zero hot-path object creation)
    this.historyNames = new Array(HISTORY_CAPACITY).fill('');
    this.historyTimes = new Float64Array(HISTORY_CAPACITY);
    this.historyPayloads = new Array(HISTORY_CAPACITY).fill(null);
    this.historyCursor = 0;
    this.totalEmitted = 0;
    this.mutedEvents = new Set();
  }

  /**
   * Subscribe a callback to an event channel.
   * @param {string} event
   * @param {Function} handler
   * @param {number} [priority=0] Higher priority executes first
   * @param {any} [context=null] Optional `this` binding
   * @returns {() => void} Unsubscribe closure
   */
  on(event, handler, priority = 0, context = null) {
    return this._subscribe(event, handler, priority, context, false);
  }

  /**
   * Subscribe a one-shot callback that automatically unsubscribes after first invocation.
   * @param {string} event
   * @param {Function} handler
   * @param {number} [priority=0]
   * @param {any} [context=null]
   * @returns {() => void}
   */
  once(event, handler, priority = 0, context = null) {
    return this._subscribe(event, handler, priority, context, true);
  }

  /**
   * Remove a specific handler from an event channel.
   * @param {string} event
   * @param {Function} handler
   */
  off(event, handler) {
    const queue = this.events.get(event);
    if (!queue) return;
    for (const entry of queue) {
      if (entry.fn === handler) entry.removed = true;
    }
    this._dropRemoved(event);
  }

  _dropRemoved(event) {
    const queue = this.events.get(event);
    if (queue) this.events.set(event, queue.filter((entry) => !entry.removed));
  }

  /**
   * Queues are replaced, never edited, so an emit in progress keeps walking the one it started with.
   */
  _subscribe(event, handler, priority, ctx, once) {
    if (typeof handler !== 'function') return () => {};
    const queue = [...(this.events.get(event) || []), { fn: handler, priority, once, ctx, removed: false }];
    if (priority !== 0) queue.sort((a, b) => b.priority - a.priority);
    this.events.set(event, queue);
    return () => this.off(event, handler);
  }

  /**
   * Register a wildcard observer notified on every non-muted event.
   * @param {Function} handler
   * @returns {() => void}
   */
  onAny(handler) {
    if (typeof handler !== 'function') return () => {};
    this.wildcardListeners.push(handler);
    return () => {
      const idx = this.wildcardListeners.indexOf(handler);
      if (idx !== -1) this.wildcardListeners.splice(idx, 1);
    };
  }

  /**
   * Temporarily mute or unmute a specific event channel.
   * @param {string} event
   * @param {boolean} muted
   */
  setMuted(event, muted) {
    if (muted) {
      this.mutedEvents.add(event);
    } else {
      this.mutedEvents.delete(event);
    }
  }

  /**
   * Dispatch an event with up to 5 positional arguments without allocating rest arrays.
   * Handlers may subscribe or unsubscribe anyone while it runs: no other listener is skipped
   * or called twice, and handlers added meanwhile first hear the next emit.
   * @param {string} event
   * @param {any} [a]
   * @param {any} [b]
   * @param {any} [c]
   * @param {any} [d]
   * @param {any} [e]
   */
  emit(event, a, b, c, d, e) {
    if (this.mutedEvents.has(event)) return;

    // Record in pre-allocated circular telemetry buffer
    const slot = this.historyCursor;
    this.historyNames[slot] = event;
    this.historyTimes[slot] = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.historyPayloads[slot] = a !== undefined ? a : null;
    this.historyCursor = (slot + 1) % HISTORY_CAPACITY;
    this.totalEmitted++;

    const queue = this.events.get(event);
    if (queue && queue.length > 0) {
      for (let i = 0; i < queue.length; i++) {
        const item = queue[i];
        if (item.removed) continue;
        if (item.once) {
          item.removed = true;
          this._dropRemoved(event);
        }
        try {
          if (item.ctx) {
            item.fn.call(item.ctx, a, b, c, d, e);
          } else {
            item.fn(a, b, c, d, e);
          }
        } catch (err) {
          console.error(`[EventBus] Handler error on "${event}":`, err);
        }
      }
    }

    if (this.wildcardListeners.length > 0) {
      for (let i = 0; i < this.wildcardListeners.length; i++) {
        try {
          this.wildcardListeners[i](event, a, b, c, d, e);
        } catch (err) {
          console.error('[EventBus] Wildcard handler error:', err);
        }
      }
    }
  }

  /**
   * Count active listeners for a given event or across the entire bus.
   * @param {string} [event]
   * @returns {number}
   */
  listenerCount(event) {
    if (event) {
      const q = this.events.get(event);
      return q ? q.length : 0;
    }
    let total = 0;
    this.events.forEach((q) => {
      total += q.length;
    });
    return total;
  }

  /**
   * Retrieve the last N emitted event records for diagnostic inspection.
   * @param {number} [count=16]
   * @returns {Array<{event: string, time: number, payload: any}>}
   */
  getRecentHistory(count = 16) {
    const out = [];
    const limit = Math.min(count, HISTORY_CAPACITY, this.totalEmitted);
    for (let i = 0; i < limit; i++) {
      const idx = (this.historyCursor - 1 - i + HISTORY_CAPACITY * 2) % HISTORY_CAPACITY;
      out.push({
        event: this.historyNames[idx],
        time: this.historyTimes[idx],
        payload: this.historyPayloads[idx]
      });
    }
    return out;
  }

  /**
   * Clear all listeners and reset history counters.
   */
  clear() {
    this.events.clear();
    this.wildcardListeners.length = 0;
    this.mutedEvents.clear();
    this.historyCursor = 0;
    this.totalEmitted = 0;
  }
}

export const eventBus = new EventBus();

/**
 * Canonical Event Dictionary for CYBERDRIVE 2099: APEX OVERDRIVE
 */
export const Events = {
  // Core Score, Combo, Speed & Progression
  SCORE_UPDATE: 'SCORE_UPDATE',
  COMBO_UPDATE: 'COMBO_UPDATE',
  SHIELD_UPDATE: 'SHIELD_UPDATE',
  BOOST_UPDATE: 'BOOST_UPDATE',
  SPEED_UPDATE: 'SPEED_UPDATE',
  SECTOR_CHANGE: 'SECTOR_CHANGE',
  CIRCUIT_CHANGED: 'CIRCUIT_CHANGED',
  GAME_MODE_CHANGED: 'GAME_MODE_CHANGED',

  // Driving, Stunts, Track Features & Physics
  GRAZE_TRIGGER: 'GRAZE_TRIGGER',
  COLLISION: 'COLLISION',
  ORB_COLLECTED: 'ORB_COLLECTED',
  /** A drone/target destroyed by weapon fire (counts toward drone medals and contracts). */
  DRONE_DESTROYED: 'DRONE_DESTROYED',
  /** A hazard rammed at boost speed or cleared by EMP: scores, but is not a drone kill. (points) */
  HAZARD_SMASHED: 'HAZARD_SMASHED',
  CAR_OVERTAKEN: 'CAR_OVERTAKEN',
  SLIPSTREAM_ACTIVE: 'SLIPSTREAM_ACTIVE',
  DRIFT_CHARGE: 'DRIFT_CHARGE',
  DRIFT_RELEASE: 'DRIFT_RELEASE',
  AIRBORNE_LAUNCH: 'AIRBORNE_LAUNCH',
  AIRBORNE_LANDING: 'AIRBORNE_LANDING',
  GAP_FALL: 'GAP_FALL', // fell into a gap in the road
  GAP_RESPAWN: 'GAP_RESPAWN', // back on the road behind it
  BARREL_ROLL_COMPLETE: 'BARREL_ROLL_COMPLETE',
  PIT_REPAIR_TICK: 'PIT_REPAIR_TICK',
  SPLIT_ROUTE_ENTER: 'SPLIT_ROUTE_ENTER',
  TUNNEL_STATE_CHANGE: 'TUNNEL_STATE_CHANGE',
  WALL_SCRAPE: 'WALL_SCRAPE',
  PERFECT_DODGE: 'PERFECT_DODGE', // a near miss made by dodging
  DODGE_START: 'DODGE_START', // direction (-1 left, 1 right)

  // Grand Prix, Laps, Checkpoints & Ghost Telemetry
  RACE_POSITION_UPDATE: 'RACE_POSITION_UPDATE',
  GRAND_PRIX_STANDINGS: 'GRAND_PRIX_STANDINGS',
  LAP_COMPLETED: 'LAP_COMPLETED',
  FINAL_LAP_TRIGGER: 'FINAL_LAP_TRIGGER',
  SECTOR_SPLIT_TIME: 'SECTOR_SPLIT_TIME',
  RACE_FINISHED: 'RACE_FINISHED',
  // Race session lifecycle (src/race/raceSession.js)
  RACE_SESSION_START: 'RACE_SESSION_START',
  RACE_COUNTDOWN: 'RACE_COUNTDOWN',
  RACE_RESULT: 'RACE_RESULT',
  LICENCE_RESULT: 'LICENCE_RESULT',
  GHOST_DELTA_UPDATE: 'GHOST_DELTA_UPDATE',
  CONTRACT_PROGRESS: 'CONTRACT_PROGRESS',
  CONTRACT_COMPLETED: 'CONTRACT_COMPLETED',

  // Player Combat, Weapons & Tactical Systems
  PLAYER_DEATH: 'PLAYER_DEATH',
  PLAYER_FIRE: 'PLAYER_FIRE',
  PLAYER_SECONDARY_FIRE: 'PLAYER_SECONDARY_FIRE',
  PLAYER_EMP: 'PLAYER_EMP',
  EMP_UPDATE: 'EMP_UPDATE',
  /** Input asks for a weapon (slot, weaponId); main.js equips it. */
  WEAPON_SELECT_REQUEST: 'WEAPON_SELECT_REQUEST',
  /** A weapon was equipped (slot, weaponId). Notification only: never equip from it. */
  WEAPON_SWITCH: 'WEAPON_SWITCH',
  SECONDARY_WEAPON_CYCLE: 'SECONDARY_WEAPON_CYCLE',
  WEAPON_HEAT_UPDATE: 'WEAPON_HEAT_UPDATE',
  SECONDARY_AMMO_UPDATE: 'SECONDARY_AMMO_UPDATE',
  SHIELD_HIT: 'SHIELD_HIT',
  /** Input asks for a parry (F / gamepad); main.js starts it on the player. */
  SHIELD_PARRY_REQUEST: 'SHIELD_PARRY_REQUEST',
  /** A parry window opened (player.triggerParry). Notification only: never re-trigger from it. */
  SHIELD_PARRY: 'SHIELD_PARRY',
  HIT_MARKER: 'HIT_MARKER',
  TARGET_LOCK_UPDATE: 'TARGET_LOCK_UPDATE',
  MINE_DROPPED: 'MINE_DROPPED',
  MINE_DETONATED: 'MINE_DETONATED',

  // UI Popups, Radio Comms, Augments & Medals
  FLOATING_TEXT: 'FLOATING_TEXT',
  ACHIEVEMENT_UNLOCKED: 'ACHIEVEMENT_UNLOCKED',
  RADIO_COMMS: 'RADIO_COMMS',
  AUGMENT_DRAFT_OPEN: 'AUGMENT_DRAFT_OPEN',
  AUGMENT_SELECTED: 'AUGMENT_SELECTED',
  GARAGE_LOADOUT_CHANGED: 'GARAGE_LOADOUT_CHANGED',

  // Mega-Boss Encounters (Omega-7, Valkyrie-X, Cerberus Train, Chronos Core)
  BOSS_SPAWN: 'BOSS_SPAWN',
  BOSS_UPDATE: 'BOSS_UPDATE',
  BOSS_DAMAGED: 'BOSS_DAMAGED',
  BOSS_PHASE_CHANGE: 'BOSS_PHASE_CHANGE',
  BOSS_DEFEATED: 'BOSS_DEFEATED',
  BOSS_WARNING: 'BOSS_WARNING',
  BOSS_ATTACK_TELEGRAPH: 'BOSS_ATTACK_TELEGRAPH',

  // Camera, Weather, Graphics & System Lifecycle
  CAMERA_MODE_CYCLE: 'CAMERA_MODE_CYCLE',
  CAMERA_MODE_CHANGED: 'CAMERA_MODE_CHANGED',
  REAR_VIEW_TOGGLE: 'REAR_VIEW_TOGGLE',
  PHOTO_MODE_TOGGLE: 'PHOTO_MODE_TOGGLE',
  PHOTO_MODE_UPDATE: 'PHOTO_MODE_UPDATE',
  WEATHER_CHANGE: 'WEATHER_CHANGE',
  LIGHTNING_FLASH: 'LIGHTNING_FLASH',
  QUALITY_CHANGE: 'QUALITY_CHANGE',
  VOLUME_CHANGE: 'VOLUME_CHANGE',
  SHAKE_CAMERA: 'SHAKE_CAMERA',
  CONTEXT_LOST: 'CONTEXT_LOST',
  CONTEXT_RESTORED: 'CONTEXT_RESTORED',
  RENDERER_RESIZE: 'RENDERER_RESIZE',
  TOGGLE_PAUSE: 'TOGGLE_PAUSE',
  RESTART_RACE: 'RESTART_RACE',
  TOGGLE_BLOOM: 'TOGGLE_BLOOM',
  TOGGLE_PARTICLES: 'TOGGLE_PARTICLES',
  SETTINGS_CHANGED: 'SETTINGS_CHANGED'
};
