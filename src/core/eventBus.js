/**
 * CYBERDRIVE 2099 - Lightweight Zero-Allocation Event Bus
 * GEMINI.md §2 Standard: Decouples gameplay logic from UI, VFX, and audio.
 */

class EventBus {
  constructor() {
    this.events = new Map();
  }

  on(event, handler) {
    if (!this.events.has(event)) {
      this.events.set(event, []);
    }
    this.events.get(event).push(handler);
    return () => this.off(event, handler);
  }

  off(event, handler) {
    const handlers = this.events.get(event);
    if (!handlers) return;
    const index = handlers.indexOf(handler);
    if (index !== -1) {
      handlers.splice(index, 1);
    }
  }

  emit(event, a, b, c, d) {
    const handlers = this.events.get(event);
    if (!handlers) return;
    // Iterate with classic loop to prevent per-call iterator allocation
    for (let i = 0, len = handlers.length; i < len; i++) {
      handlers[i](a, b, c, d);
    }
  }

  clear() {
    this.events.clear();
  }
}

export const eventBus = new EventBus();

// Core Event Types
export const Events = {
  // Gameplay Events
  SCORE_UPDATE: 'SCORE_UPDATE',
  COMBO_UPDATE: 'COMBO_UPDATE',
  SHIELD_UPDATE: 'SHIELD_UPDATE',
  BOOST_UPDATE: 'BOOST_UPDATE',
  SPEED_UPDATE: 'SPEED_UPDATE',
  SECTOR_CHANGE: 'SECTOR_CHANGE',
  GRAZE_TRIGGER: 'GRAZE_TRIGGER',
  COLLISION: 'COLLISION',
  ORB_COLLECTED: 'ORB_COLLECTED',
  DRONE_DESTROYED: 'DRONE_DESTROYED',
  CAR_OVERTAKEN: 'CAR_OVERTAKEN',
  RACE_POSITION_UPDATE: 'RACE_POSITION_UPDATE',
  PLAYER_DEATH: 'PLAYER_DEATH',
  PLAYER_FIRE: 'PLAYER_FIRE',
  PLAYER_EMP: 'PLAYER_EMP',
  EMP_UPDATE: 'EMP_UPDATE',
  SHIELD_HIT: 'SHIELD_HIT',
  HIT_MARKER: 'HIT_MARKER',
  FLOATING_TEXT: 'FLOATING_TEXT',
  ACHIEVEMENT_UNLOCKED: 'ACHIEVEMENT_UNLOCKED',

  // Boss Combat Events (§4.3)
  BOSS_SPAWN: 'BOSS_SPAWN',
  BOSS_UPDATE: 'BOSS_UPDATE',
  BOSS_DEFEATED: 'BOSS_DEFEATED',
  BOSS_WARNING: 'BOSS_WARNING',

  // System Events
  QUALITY_CHANGE: 'QUALITY_CHANGE',
  VOLUME_CHANGE: 'VOLUME_CHANGE',
  SHAKE_CAMERA: 'SHAKE_CAMERA',
  CONTEXT_LOST: 'CONTEXT_LOST',
  CONTEXT_RESTORED: 'CONTEXT_RESTORED'
};
