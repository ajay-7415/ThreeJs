/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Multi-Modal Input System & Controller Hub
 * GEMINI.md §4.4 & §8 Standard:
 * - Decoupled abstract action state
 * - Keyboard: WASD / Arrows / Space / Shift / X / Q / E / F / C / R / P / Z / V / 1-3
 * - Mouse cursor-guided steering with lateral interpolation
 * - HTML5 Gamepad API with dead-zone handling and vibration rumble
 * - Full keybinding rebinding API matching menus.js:
 *   - listenForNextKey(action, cb), listeningForAction, keybinds getter, getKeyLabel(code)
 */

import { eventBus, Events } from '../core/eventBus.js';
import { gameState, GameState } from '../core/state.js';
import { saveSystem } from '../core/save.js';

export const DEFAULT_KEYBINDS = {
  steerLeft: 'KeyA',
  steerRight: 'KeyD',
  boost: 'Space',
  brake: 'ShiftLeft',
  jump: 'KeyV',
  dodge: 'KeyZ',
  fire: 'KeyX',
  secondaryFire: 'KeyQ',
  parry: 'KeyF',
  emp: 'KeyE',
  cameraCycle: 'KeyC',
  rearView: 'KeyR',
  photoMode: 'KeyP',
  restart: 'Backspace'
};

/** Screens over the race that Escape closes, or that need an answer: it must not resume the race behind them. */
const ESCAPE_BLOCKERS = ['settings-modal', 'howtoplay-modal', 'augment-draft-modal', 'runtime-error-overlay']
  .map((id) => `#${id}:not(.hidden)`).join();

/** Restarting throws the race away, so it takes a hold and not a press (seconds). */
export const RESTART_HOLD_S = 0.7;

/**
 * Moves that belong to the simulation: they are polled like steering, but a tap shorter than a
 * frame still counts, because it is remembered until a fixed step has seen it.
 */
const TAP_ACTIONS = ['jump', 'dodge'];
const TOUCH_TAPS = { 'touch-jump-btn': 'jump', 'touch-dodge-btn': 'dodge' };

/** Actions added after the first saves were made. If a save uses their default key, they get a spare one. */
const LATER_ACTIONS = ['jump', 'dodge', 'restart'];
const SPARE_KEYS = ['KeyZ', 'KeyV', 'KeyG', 'KeyH', 'KeyB', 'KeyN', 'KeyT', 'KeyY'];

/** Actions fired once per key press. If two share a key, the first one listed wins. */
const PRESS_ACTIONS = /** @type {Array<[string, () => void]>} */ ([
  ['fire', () => eventBus.emit(Events.PLAYER_FIRE)],
  ['emp', () => eventBus.emit(Events.PLAYER_EMP)],
  ['secondaryFire', () => eventBus.emit(Events.PLAYER_SECONDARY_FIRE)],
  ['parry', () => eventBus.emit(Events.SHIELD_PARRY_REQUEST)],
  ['photoMode', () => eventBus.emit(Events.PHOTO_MODE_TOGGLE)],
  ['cameraCycle', () => eventBus.emit(Events.CAMERA_MODE_CYCLE)],
  ['rearView', () => eventBus.emit(Events.REAR_VIEW_TOGGLE, true)]
]);

/**
 * Saved bindings over the defaults. Older saves hold fire on the boost key: it did nothing
 * then, and would now fire on every boost.
 * @param {Record<string, string>|null} saved
 */
function mergeBindings(saved) {
  const merged = { ...DEFAULT_KEYBINDS, ...(saved || {}) };
  if (merged.fire === merged.boost) merged.fire = DEFAULT_KEYBINDS.fire;
  for (const action of LATER_ACTIONS) {
    if (saved?.[action]) continue;
    const used = Object.keys(merged).filter((a) => a !== action).map((a) => merged[a]);
    if (used.includes(merged[action])) merged[action] = SPARE_KEYS.find((k) => !used.includes(k));
  }
  return merged;
}

const KEY_LABELS = {
  KeyA: 'A', KeyB: 'B', KeyC: 'C', KeyD: 'D', KeyE: 'E', KeyF: 'F', KeyG: 'G', KeyH: 'H',
  KeyI: 'I', KeyJ: 'J', KeyK: 'K', KeyL: 'L', KeyM: 'M', KeyN: 'N', KeyO: 'O', KeyP: 'P',
  KeyQ: 'Q', KeyR: 'R', KeyS: 'S', KeyT: 'T', KeyU: 'U', KeyV: 'V', KeyW: 'W', KeyX: 'X',
  KeyY: 'Y', KeyZ: 'Z',
  Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Digit5: '5',
  Space: 'SPACE',
  ShiftLeft: 'L-SHIFT',
  ShiftRight: 'R-SHIFT',
  ControlLeft: 'L-CTRL',
  ControlRight: 'R-CTRL',
  AltLeft: 'L-ALT',
  ArrowUp: 'UP',
  ArrowDown: 'DOWN',
  ArrowLeft: 'LEFT',
  ArrowRight: 'RIGHT',
  Enter: 'ENTER',
  Escape: 'ESC',
  Tab: 'TAB',
  Backspace: 'BACKSPACE'
};

export class InputSystem {
  constructor() {
    this.actions = {
      steer: 0,
      boost: false,
      brake: false,
      fire: false,
      pause: false,
      pitchUp: false,
      pitchDown: false,
      jump: false,
      dodge: false
    };

    // Remappable Keybindings
    this.bindings = mergeBindings(saveSystem.getSetting('keybinds'));

    this.listeningForAction = null;
    this._rebindCallback = null;

    // Internal raw inputs
    this.keys = new Set();
    this.mouseNormalizedX = 0;
    this.useMouseSteer = false;
    this.touchSteer = 0;
    this.touchBoost = false;
    this.touchPointers = new Map();
    /** Taps no fixed step has seen yet. @type {Record<string, boolean>} */
    this.taps = { jump: false, dodge: false };

    /** The restart key is down since a press in this race. Key repeat does not count as a press. */
    this._restartKeyDown = false;
    /** A held gamepad button must be let go before it counts again. */
    this._restartPadUsed = false;
    this._restartHeld = 0;
    this.gamepadHeld = { jump: false, dodge: false };
    this.abortController = new AbortController();

    this._bindListeners();
  }

  get keybinds() {
    const res = {};
    for (const action in this.bindings) {
      res[action] = [this.bindings[action]];
    }
    return res;
  }

  getKeyLabel(code) {
    if (!code) return 'NONE';
    return KEY_LABELS[code] || code.replace('Key', '').replace('Digit', '');
  }

  rebind(actionKey, keyCode) {
    this.setBinding(actionKey, keyCode);
  }

  handleRebindKey(keyCode) {
    if (this._rebindCallback) {
      const cb = this._rebindCallback;
      this._rebindCallback = null;
      cb(keyCode);
    }
  }

  /** Assign a key. An action that already had it takes over this action's old key. */
  setBinding(actionKey, keyCode) {
    if (!DEFAULT_KEYBINDS[actionKey]) return;
    const other = Object.keys(this.bindings).find((a) => a !== actionKey && this.bindings[a] === keyCode);
    if (other) this.bindings[other] = this.bindings[actionKey];
    this.bindings[actionKey] = keyCode;
    saveSystem.setSetting('keybinds', { ...this.bindings });
  }

  resetBindings() {
    this.bindings = { ...DEFAULT_KEYBINDS };
    saveSystem.setSetting('keybinds', { ...this.bindings });
  }

  listenForNextKey(actionOrCb, cb = null) {
    if (typeof actionOrCb === 'string') {
      this.listeningForAction = actionOrCb;
      this._rebindCallback = (keyCode) => {
        if (keyCode !== 'Escape') this.setBinding(actionOrCb, keyCode); // Escape cancels
        this.listeningForAction = null;
        if (cb) cb(keyCode);
      };
    } else if (typeof actionOrCb === 'function') {
      this.listeningForAction = 'custom';
      this._rebindCallback = (keyCode) => {
        this.listeningForAction = null;
        actionOrCb(keyCode);
      };
    }
  }

  reset() {
    this.keys.clear();
    this.touchPointers.clear();
    this.mouseNormalizedX = 0;
    this.useMouseSteer = false;
    this.touchSteer = 0;
    this.touchBoost = false;
    this.actions.steer = 0;
    this.actions.boost = false;
    this.actions.brake = false;
    this.actions.fire = false;
    this.actions.pause = false;
    this.actions.pitchUp = false;
    this.actions.pitchDown = false;
    this.actions.jump = false;
    this.actions.dodge = false;
    this.clearTaps();
    this._restartKeyDown = false;
    this._restartPadUsed = true;
    this._restartHeld = 0;
    this.listeningForAction = null;
    this._rebindCallback = null;
    // The key-up is lost when the window loses focus while rear view is held.
    eventBus.emit(Events.REAR_VIEW_TOGGLE, false);
  }

  /** Forget remembered taps: a fixed step has used them, or they came before the race started. */
  clearTaps() {
    this.taps.jump = false;
    this.taps.dodge = false;
  }

  _bindListeners() {
    if (typeof window === 'undefined') return;
    const { signal } = this.abortController;

    // Read the state before bubble-phase handlers dismiss an overlay.
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.code !== 'Escape' || e.repeat || this._rebindCallback || this.listeningForAction) return;
        if (e.defaultPrevented || document.querySelector(ESCAPE_BLOCKERS)) return;
        if (gameState.is(GameState.PLAYING) || gameState.is(GameState.PAUSED)) eventBus.emit(Events.TOGGLE_PAUSE);
        else if (gameState.is(GameState.PHOTO_MODE)) eventBus.emit(Events.PHOTO_MODE_TOGGLE);
      },
      { signal, capture: true }
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (this._rebindCallback) {
          e.preventDefault();
          e.stopImmediatePropagation(); // the key is being assigned: no other shortcut may act on it
          const cb = this._rebindCallback;
          this._rebindCallback = null;
          cb(e.code);
          return;
        }

        // The photo key also closes the studio, even with one of its sliders in focus.
        if (gameState.is(GameState.PHOTO_MODE)) {
          if (e.code === this.bindings.photoMode && !e.repeat) eventBus.emit(Events.PHOTO_MODE_TOGGLE);
          return;
        }

        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) {
          return;
        }

        this.keys.add(e.code);

        // Menu shortcuts (notably C for Career) must not switch camera views.
        if (!gameState.is(GameState.PLAYING) || e.repeat) return;
        const tap = TAP_ACTIONS.find((action) => this.bindings[action] === e.code);
        if (tap) this.taps[tap] = true;
        if (e.code === this.bindings.restart) this._restartKeyDown = true;
        // Gameplay Shortcuts
        const press = PRESS_ACTIONS.find(([action]) => this.bindings[action] === e.code);
        if (press) {
          press[1]();
        } else if (e.code === 'Digit1') {
          eventBus.emit(Events.WEAPON_SELECT_REQUEST, 'primary', 'PLASMA_CANNONS');
        } else if (e.code === 'Digit2') {
          eventBus.emit(Events.WEAPON_SELECT_REQUEST, 'primary', 'HYPER_RAILGUN');
        } else if (e.code === 'Digit3') {
          eventBus.emit(Events.WEAPON_SELECT_REQUEST, 'primary', 'ARC_LIGHTNING');
        } else if (e.code === 'Digit4') {
          eventBus.emit(Events.SECONDARY_WEAPON_CYCLE);
        }
      },
      { signal }
    );

    window.addEventListener(
      'keyup',
      (e) => {
        this.keys.delete(e.code);
        if (e.code === this.bindings.restart) this._restartKeyDown = false;
        if (e.code === this.bindings.rearView) {
          eventBus.emit(Events.REAR_VIEW_TOGGLE, false);
        }
      },
      { signal }
    );

    // Track each finger separately so releasing boost never releases steering.
    const syncTouch = () => {
      let steer = 0;
      this.touchBoost = false;
      for (const id of this.touchPointers.values()) {
        if (id === 'touch-left-btn') steer--;
        if (id === 'touch-right-btn') steer++;
        if (id === 'touch-boost-btn') this.touchBoost = true;
      }
      this.touchSteer = Math.sign(steer);
    };
    const release = (e) => {
      if (this.touchPointers.delete(e.pointerId)) syncTouch();
    };
    window.addEventListener('pointerup', release, { signal });
    window.addEventListener('pointercancel', release, { signal });
    window.addEventListener('lostpointercapture', release, { signal });

    // Mouse Steering
    window.addEventListener(
      'pointermove',
      (e) => {
        if (!gameState.is(GameState.PLAYING)) return;
        if (e.pointerType === 'touch' || this.touchPointers.has(e.pointerId)) return;
        const halfW = window.innerWidth * 0.5;
        this.mouseNormalizedX = (e.clientX - halfW) / halfW;
        this.useMouseSteer = true;
      },
      { signal }
    );

    window.addEventListener(
      'pointerdown',
      (e) => {
        if (!gameState.is(GameState.PLAYING)) return;
        const target = e.target;
        const control = target?.closest?.('.touch-zone');
        if (control) {
          e.preventDefault();
          this.useMouseSteer = false;
          control.setPointerCapture?.(e.pointerId);
          if (control.id === 'touch-emp-btn') eventBus.emit(Events.PLAYER_EMP);
          else if (control.id === 'touch-fire-btn') eventBus.emit(Events.PLAYER_FIRE);
          else if (TOUCH_TAPS[control.id]) this.taps[TOUCH_TAPS[control.id]] = true;
          else {
            this.touchPointers.set(e.pointerId, control.id);
            syncTouch();
          }
          return;
        }
        if (target && (target.closest('button') || target.closest('.glass-card') || target.closest('input'))) {
          return;
        }

        if (e.button === 0) {
          eventBus.emit(Events.PLAYER_FIRE);
        } else if (e.button === 1) {
          eventBus.emit(Events.PLAYER_SECONDARY_FIRE);
        } else if (e.button === 2) {
          eventBus.emit(Events.PLAYER_EMP);
        }
      },
      { signal }
    );

    // Context menu suppression
    window.addEventListener('contextmenu', (e) => {
      if (gameState.is(GameState.PLAYING)) {
        e.preventDefault();
      }
    }, { signal });
  }

  poll(dt) {
    let kbSteer = 0;
    if (this.keys.has(this.bindings.steerLeft) || this.keys.has('ArrowLeft')) kbSteer -= 1;
    if (this.keys.has(this.bindings.steerRight) || this.keys.has('ArrowRight')) kbSteer += 1;

    let kbBoost = this.keys.has(this.bindings.boost) || this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const kbBrake = this.keys.has(this.bindings.brake) || this.keys.has('KeyS') || this.keys.has('ArrowDown');

    if (this.touchSteer !== undefined && this.touchSteer !== 0) {
      kbSteer = this.touchSteer;
    }
    if (this.touchBoost) {
      kbBoost = true;
    }

    if (kbSteer !== 0) {
      this.useMouseSteer = false;
      this.actions.steer = kbSteer;
    } else if (this.useMouseSteer) {
      if (Math.abs(this.mouseNormalizedX) < 0.06) {
        this.actions.steer = 0;
      } else {
        this.actions.steer = Math.max(-1, Math.min(1, this.mouseNormalizedX * 1.3));
      }
    } else {
      this.actions.steer = 0;
    }

    this._pollGamepad();

    this.actions.boost = kbBoost || this.gamepadBoost;
    this.actions.brake = kbBrake || this.gamepadBrake;
    this.actions.pitchUp = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    this.actions.pitchDown = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    this.actions.jump = this.taps.jump || this.gamepadHeld.jump || this.keys.has(this.bindings.jump);
    this.actions.dodge = this.taps.dodge || this.gamepadHeld.dodge || this.keys.has(this.bindings.dodge);

    this._pollRestart(dt);
    return this.actions;
  }

  /** How far the restart control has been held, 0..1. */
  get restartProgress() {
    return Math.min(1, this._restartHeld / RESTART_HOLD_S);
  }

  /** @param {number} dt */
  _pollRestart(dt) {
    if (!this.gamepadHeld.restart) this._restartPadUsed = false;
    const held = this._restartKeyDown || (this.gamepadHeld.restart && !this._restartPadUsed);
    this._restartHeld = held ? this._restartHeld + dt : 0;
    if (this._restartHeld < RESTART_HOLD_S) return;
    this.reset(); // the control has to be let go before it can restart again
    eventBus.emit(Events.RESTART_RACE);
  }

  _pollGamepad() {
    this.gamepadBoost = false;
    this.gamepadBrake = false;
    this.gamepadHeld.jump = false;
    this.gamepadHeld.dodge = false;
    this.gamepadHeld.restart = false;

    if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
    const gamepads = navigator.getGamepads();
    if (!gamepads || !gamepads[0]) return;

    const gp = gamepads[0];
    if (!gp) return;

    const stickX = gp.axes[0];
    if (Math.abs(stickX) > 0.15) {
      this.actions.steer = stickX;
      this.useMouseSteer = false;
    }

    if (gp.buttons[14]?.pressed) this.actions.steer = -1;
    if (gp.buttons[15]?.pressed) this.actions.steer = 1;

    if (gp.buttons[0]?.pressed || gp.buttons[7]?.value > 0.5) {
      this.gamepadBoost = true;
    }
    if (gp.buttons[6]?.value > 0.5) {
      this.gamepadBrake = true;
    }
    this.gamepadHeld.jump = !!gp.buttons[4]?.pressed;
    this.gamepadHeld.dodge = !!gp.buttons[1]?.pressed;
    this.gamepadHeld.restart = !!gp.buttons[8]?.pressed;

    if (gp.buttons[2]?.pressed || gp.buttons[5]?.pressed) {
      if (!this._lastGpFire) eventBus.emit(Events.PLAYER_FIRE);
      this._lastGpFire = true;
    } else {
      this._lastGpFire = false;
    }

    if (gp.buttons[3]?.pressed) {
      if (!this._lastGpEmp) eventBus.emit(Events.PLAYER_EMP);
      this._lastGpEmp = true;
    } else {
      this._lastGpEmp = false;
    }
  }

  triggerHapticRumble(durationMs = 120, weakIntensity = 0.5, strongIntensity = 0.7) {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
    const gamepads = navigator.getGamepads();
    if (!gamepads || !gamepads[0]) return;

    const actuator = gamepads[0].vibrationActuator;
    if (actuator && actuator.playEffect) {
      actuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: durationMs,
        weakMagnitude: weakIntensity,
        strongMagnitude: strongIntensity,
      }).catch(() => {});
    }
  }

  destroy() {
    this.abortController.abort();
  }
}

export const inputSystem = new InputSystem();
