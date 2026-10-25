/**
 * CYBERDRIVE 2099 - Multi-Modal Input System
 * GEMINI.md §4.4 Standard
 * - Decoupled abstract action state
 * - Keyboard: WASD / Arrows / Space / Shift / F / Esc
 * - Mouse cursor-guided steering with lateral interpolation
 * - HTML5 Gamepad API with dead-zone handling and vibration rumble
 * - Mobile dynamic touch / virtual controls
 */

import { eventBus, Events } from '../core/eventBus.js';
import { gameState, GameState } from '../core/state.js';

class InputSystem {
  constructor() {
    this.actions = {
      steer: 0,       // -1.0 (full left) to +1.0 (full right)
      boost: false,   // boolean
      brake: false,   // boolean
      fire: false,    // boolean
      pause: false,   // boolean
    };

    // Internal raw inputs
    this.keys = new Set();
    this.mouseNormalizedX = 0;
    this.useMouseSteer = false;
    this.touchSteer = 0;
    this.touchBoost = false;
    this.abortController = new AbortController();

    this._bindListeners();
  }

  reset() {
    this.keys.clear();
    this.mouseNormalizedX = 0;
    this.useMouseSteer = false;
    this.touchSteer = 0;
    this.touchBoost = false;
    this.actions.steer = 0;
    this.actions.boost = false;
    this.actions.brake = false;
    this.actions.fire = false;
    this.actions.pause = false;
  }

  _bindListeners() {
    const { signal } = this.abortController;

    // Keyboard Listeners
    window.addEventListener(
      'keydown',
      (e) => {
        this.keys.add(e.code);

        // Instant Action Triggers
        if (e.code === 'KeyF' || e.code === 'Enter') {
          eventBus.emit(Events.PLAYER_FIRE);
        }
        if (e.code === 'KeyP' || e.code === 'Escape') {
          this.actions.pause = true;
          eventBus.emit('TOGGLE_PAUSE');
        }
      },
      { signal }
    );

    window.addEventListener(
      'keyup',
      (e) => {
        this.keys.delete(e.code);
        if (e.code === 'KeyP' || e.code === 'Escape') {
          this.actions.pause = false;
        }
      },
      { signal }
    );

    // Mouse Steering - only active when playing to avoid menu clicks throwing ship
    window.addEventListener(
      'mousemove',
      (e) => {
        if (!gameState.is(GameState.PLAYING)) return;
        // Calculate lateral offset from screen center (-1 to +1)
        this.mouseNormalizedX = (e.clientX / window.innerWidth) * 2 - 1;
        this.useMouseSteer = true;
      },
      { signal }
    );

    window.addEventListener(
      'pointerdown',
      (e) => {
        // Left click to fire plasma blasters during playing
        if (e.button === 0 && gameState.is(GameState.PLAYING)) {
          const target = e.target;
          if (target && (target.closest('button') || target.closest('.glass-card') || target.closest('input'))) {
            return;
          }
          eventBus.emit(Events.PLAYER_FIRE);
        }
      },
      { signal }
    );

    // Mobile Virtual Controls
    const btnLeft = document.getElementById('touch-left-btn');
    const btnRight = document.getElementById('touch-right-btn');
    const btnBoost = document.getElementById('touch-boost-btn');
    const btnFire = document.getElementById('touch-fire-btn');

    if (btnLeft) {
      btnLeft.addEventListener('pointerdown', () => { this.touchSteer = -1; }, { signal });
      btnLeft.addEventListener('pointerup', () => { this.touchSteer = 0; }, { signal });
      btnLeft.addEventListener('pointerleave', () => { this.touchSteer = 0; }, { signal });
      btnLeft.addEventListener('pointercancel', () => { this.touchSteer = 0; }, { signal });
    }
    if (btnRight) {
      btnRight.addEventListener('pointerdown', () => { this.touchSteer = 1; }, { signal });
      btnRight.addEventListener('pointerup', () => { this.touchSteer = 0; }, { signal });
      btnRight.addEventListener('pointerleave', () => { this.touchSteer = 0; }, { signal });
      btnRight.addEventListener('pointercancel', () => { this.touchSteer = 0; }, { signal });
    }
    if (btnBoost) {
      btnBoost.addEventListener('pointerdown', () => { this.touchBoost = true; }, { signal });
      btnBoost.addEventListener('pointerup', () => { this.touchBoost = false; }, { signal });
      btnBoost.addEventListener('pointerleave', () => { this.touchBoost = false; }, { signal });
      btnBoost.addEventListener('pointercancel', () => { this.touchBoost = false; }, { signal });
    }
    if (btnFire) {
      btnFire.addEventListener('pointerdown', () => { eventBus.emit(Events.PLAYER_FIRE); }, { signal });
    }
  }

  poll(dt) {
    // 1. Keyboard Polling
    let kbSteer = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kbSteer -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kbSteer += 1;

    let kbBoost = this.keys.has('Space') || this.keys.has('KeyW') || this.keys.has('ArrowUp');
    let kbBrake = this.keys.has('KeyS') || this.keys.has('ShiftLeft') || this.keys.has('ArrowDown');

    // 2. Touch Override
    if (this.touchSteer !== undefined && this.touchSteer !== 0) {
      kbSteer = this.touchSteer;
    }
    if (this.touchBoost) {
      kbBoost = true;
    }

    // 3. Mouse Steer Blend (if keyboard is idle)
    if (kbSteer !== 0) {
      this.useMouseSteer = false;
      this.actions.steer = kbSteer;
    } else if (this.useMouseSteer) {
      // Dead-zone around center (±0.06)
      if (Math.abs(this.mouseNormalizedX) < 0.06) {
        this.actions.steer = 0;
      } else {
        this.actions.steer = Math.max(-1, Math.min(1, this.mouseNormalizedX * 1.3));
      }
    } else {
      this.actions.steer = 0;
    }

    // 4. Gamepad API Polling (§4.4)
    this._pollGamepad();

    this.actions.boost = kbBoost || this.gamepadBoost;
    this.actions.brake = kbBrake || this.gamepadBrake;

    return this.actions;
  }

  _pollGamepad() {
    this.gamepadBoost = false;
    this.gamepadBrake = false;

    if (!navigator.getGamepads) return;
    const gamepads = navigator.getGamepads();
    if (!gamepads || !gamepads[0]) return;

    const gp = gamepads[0];
    if (!gp) return;

    // Left analog stick X with 0.15 deadzone
    const stickX = gp.axes[0];
    if (Math.abs(stickX) > 0.15) {
      this.actions.steer = stickX;
      this.useMouseSteer = false;
    }

    // D-Pad
    if (gp.buttons[14]?.pressed) this.actions.steer = -1;
    if (gp.buttons[15]?.pressed) this.actions.steer = 1;

    // Bottom face button (A / Cross) or Right Trigger for Boost
    if (gp.buttons[0]?.pressed || gp.buttons[7]?.value > 0.5) {
      this.gamepadBoost = true;
    }

    // Left Trigger for Brake
    if (gp.buttons[6]?.value > 0.5 || gp.buttons[1]?.pressed) {
      this.gamepadBrake = true;
    }

    // Right face button (B / Circle) or X for Fire
    if (gp.buttons[2]?.pressed || gp.buttons[5]?.pressed) {
      if (!this._lastGpFire) {
        eventBus.emit(Events.PLAYER_FIRE);
      }
      this._lastGpFire = true;
    } else {
      this._lastGpFire = false;
    }
  }

  triggerHapticRumble(durationMs = 120, weakIntensity = 0.5, strongIntensity = 0.7) {
    if (!navigator.getGamepads) return;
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
