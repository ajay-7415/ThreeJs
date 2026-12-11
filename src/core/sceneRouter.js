// @ts-check
/**
 * CYBERDRIVE 2099 — Scene router (GEMINI.md §2 state machine with owned resources).
 *
 * The top-level `StateMachine` (core/state.js) decides *which* state the game is in.
 * The router attaches a *scene* to a state: when the state is entered the scene's
 * `enter` runs with a fresh child `Lifetime`; when the state is left that lifetime is
 * disposed, which removes every listener, timer, subscription and GPU resource the
 * scene registered. New screens (career hub, track editor, online lobby, online race)
 * therefore cannot leak into each other no matter how the player navigates.
 *
 * States without a registered scene are ignored, so legacy states keep working
 * through their existing `gameState.on(...)` hooks.
 */

import { appLifetime } from './lifecycle.js';
import { gameState } from './state.js';

/**
 * @typedef {object} SceneContext
 * @property {import('./lifecycle.js').Lifetime} lifetime   Disposed automatically when the scene exits.
 * @property {any} payload         Payload passed to `transitionTo`.
 * @property {string|null} from    Previous top-level state.
 * @property {SceneRouter} router
 */

/**
 * @typedef {object} SceneDefinition
 * @property {(ctx: SceneContext) => void} enter
 * @property {(ctx: SceneContext, next: string) => void} [exit]  Runs before the lifetime is disposed.
 * @property {(dt: number, ctx: SceneContext) => void} [update]  Called from the main loop while active.
 * @property {boolean} [keepAliveWhilePaused]  Keep the scene mounted while the state machine is PAUSED
 *   or in PHOTO_MODE (an online race must keep its socket while the pause menu is open).
 */

/** States that overlay a scene instead of replacing it. */
const OVERLAY_STATES = new Set(['PAUSED', 'PHOTO_MODE']);

export class SceneRouter {
  /**
   * @param {{ current: string, onTransition: (cb: (next: string, from: string, payload: any) => void) => (() => void) }} stateMachine
   * @param {import('./lifecycle.js').Lifetime} [rootLifetime]
   */
  constructor(stateMachine, rootLifetime = appLifetime) {
    this.stateMachine = stateMachine;
    this.root = rootLifetime;
    /** @type {Map<string, SceneDefinition>} */
    this.scenes = new Map();
    /** @type {string|null} */
    this.activeState = null;
    /** @type {SceneContext|null} */
    this.activeCtx = null;
    /** @type {Array<{state: string, event: 'enter'|'exit'|'suspend'|'error', at: number}>} */
    this.history = [];

    const off = stateMachine.onTransition((next, from, payload) => this._onTransition(next, from, payload));
    this.root.onDispose(() => {
      off();
      this._unmount(null);
    });
  }

  /**
   * Attach a scene to a top-level state.
   * @param {string} state
   * @param {SceneDefinition} scene
   * @returns {this}
   */
  register(state, scene) {
    if (!scene || typeof scene.enter !== 'function') {
      throw new TypeError(`[SceneRouter] scene for ${state} needs an enter() function`);
    }
    if (this.scenes.has(state)) {
      throw new Error(`[SceneRouter] a scene is already registered for ${state}`);
    }
    this.scenes.set(state, scene);
    // Registering the scene for the state we are already in mounts it immediately.
    if (this.stateMachine.current === state && this.activeState === null) {
      this._mount(state, null, null);
    }
    return this;
  }

  /** @param {string} state */
  has(state) {
    return this.scenes.has(state);
  }

  /** Tick the active scene (allocation-free). @param {number} dt */
  update(dt) {
    const ctx = this.activeCtx;
    if (!ctx || this.activeState === null) return;
    const scene = this.scenes.get(this.activeState);
    if (scene && scene.update && !OVERLAY_STATES.has(this.stateMachine.current)) {
      scene.update(dt, ctx);
    }
  }

  /**
   * @param {string} next
   * @param {string} from
   * @param {any} payload
   */
  _onTransition(next, from, payload) {
    // Entering an overlay state: keep a scene that asked to survive pauses.
    if (OVERLAY_STATES.has(next) && this.activeState !== null) {
      const active = this.scenes.get(this.activeState);
      if (active && active.keepAliveWhilePaused) {
        this._log(this.activeState, 'suspend');
        return;
      }
    }
    // Returning from an overlay to the scene we kept alive: nothing to do.
    if (OVERLAY_STATES.has(from) && next === this.activeState && !(payload && payload.restart)) {
      return;
    }

    this._unmount(next);
    if (this.scenes.has(next)) this._mount(next, from, payload);
  }

  /**
   * @param {string} state
   * @param {string|null} from
   * @param {any} payload
   */
  _mount(state, from, payload) {
    const scene = /** @type {SceneDefinition} */ (this.scenes.get(state));
    const lifetime = this.root.child(`scene:${state}`);
    /** @type {SceneContext} */
    const ctx = { lifetime, payload, from, router: this };
    this.activeState = state;
    this.activeCtx = ctx;
    this._log(state, 'enter');
    try {
      scene.enter(ctx);
    } catch (err) {
      this._log(state, 'error');
      console.error(`[SceneRouter] enter(${state}) failed:`, err);
      // Surface through the global handler (error overlay) without leaving a half-mounted scene.
      lifetime.dispose();
      this.activeState = null;
      this.activeCtx = null;
      queueMicrotask(() => { throw err; });
    }
  }

  /** @param {string|null} next */
  _unmount(next) {
    if (this.activeState === null || !this.activeCtx) return;
    const state = this.activeState;
    const ctx = this.activeCtx;
    const scene = this.scenes.get(state);
    this.activeState = null;
    this.activeCtx = null;
    if (scene && scene.exit) {
      try {
        scene.exit(ctx, next ?? '');
      } catch (err) {
        console.error(`[SceneRouter] exit(${state}) failed:`, err);
      }
    }
    ctx.lifetime.dispose();
    this._log(state, 'exit');
  }

  /**
   * @param {string} state
   * @param {'enter'|'exit'|'suspend'|'error'} event
   */
  _log(state, event) {
    if (this.history.length >= 32) this.history.shift();
    this.history.push({ state, event, at: typeof performance !== 'undefined' ? performance.now() : Date.now() });
  }
}

/** App-wide router bound to the global state machine. */
export const sceneRouter = new SceneRouter(gameState, appLifetime);
