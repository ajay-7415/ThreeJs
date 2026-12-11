/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Hierarchical Game State Machine
 * Engineered to Top 1% Three.js Standards:
 * - Explicit state transitions with enter, exit, and guard hooks
 * - Sub-state tracking for Gameplay (Countdown, Racing, BossFight, AugmentDraft, StageClear)
 * - Elapsed state time tracking and transition history ring buffer
 * - Zero hot-path allocations during state queries
 */

export const GameState = {
  BOOT: 'BOOT',
  LOADING: 'LOADING',
  MENU: 'MENU',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  AUGMENT_DRAFT: 'AUGMENT_DRAFT',
  PHOTO_MODE: 'PHOTO_MODE',
  STAGE_CLEAR: 'STAGE_CLEAR',
  GAMEOVER: 'GAMEOVER',
  // Expansion scenes (mounted by core/sceneRouter.js with their own Lifetime)
  CAREER_HUB: 'CAREER_HUB',
  TRACK_EDITOR: 'TRACK_EDITOR',
  LOBBY: 'LOBBY',
  ONLINE_RACE: 'ONLINE_RACE'
};

export const PlaySubState = {
  COUNTDOWN: 'COUNTDOWN',
  ACTIVE_RACE: 'ACTIVE_RACE',
  BOSS_ENCOUNTER: 'BOSS_ENCOUNTER',
  SECTOR_WARP: 'SECTOR_WARP',
  FINISH_SEQUENCE: 'FINISH_SEQUENCE'
};

const VALID_TRANSITIONS = {
  [GameState.BOOT]: [GameState.LOADING, GameState.MENU],
  [GameState.LOADING]: [GameState.MENU, GameState.PLAYING],
  [GameState.MENU]: [
    GameState.PLAYING,
    GameState.LOADING,
    GameState.CAREER_HUB,
    GameState.TRACK_EDITOR,
    GameState.LOBBY
  ],
  [GameState.PLAYING]: [
    GameState.PAUSED,
    GameState.AUGMENT_DRAFT,
    GameState.PHOTO_MODE,
    GameState.STAGE_CLEAR,
    GameState.GAMEOVER,
    GameState.MENU,
    GameState.PLAYING,
    GameState.CAREER_HUB // career event finished / licence drill graded
  ],
  [GameState.PAUSED]: [
    GameState.PLAYING,
    GameState.ONLINE_RACE,
    GameState.PHOTO_MODE,
    GameState.MENU,
    GameState.GAMEOVER,
    GameState.CAREER_HUB,
    GameState.TRACK_EDITOR
  ],
  [GameState.AUGMENT_DRAFT]: [
    GameState.PLAYING,
    GameState.PAUSED,
    GameState.MENU
  ],
  [GameState.PHOTO_MODE]: [
    GameState.PAUSED,
    GameState.PLAYING,
    GameState.MENU
  ],
  [GameState.STAGE_CLEAR]: [
    GameState.PLAYING,
    GameState.MENU,
    GameState.GAMEOVER
  ],
  [GameState.GAMEOVER]: [
    GameState.PLAYING,
    GameState.MENU,
    GameState.CAREER_HUB,
    GameState.TRACK_EDITOR,
    GameState.LOBBY
  ],
  [GameState.CAREER_HUB]: [GameState.MENU, GameState.PLAYING],
  [GameState.TRACK_EDITOR]: [GameState.MENU, GameState.PLAYING],
  [GameState.LOBBY]: [GameState.MENU, GameState.ONLINE_RACE],
  [GameState.ONLINE_RACE]: [GameState.PAUSED, GameState.LOBBY, GameState.MENU, GameState.GAMEOVER]
};

export class StateMachine {
  constructor() {
    this.current = GameState.BOOT;
    this.previous = null;
    this.subState = PlaySubState.ACTIVE_RACE;
    this.stateEnteredAt = typeof performance !== 'undefined' ? performance.now() : 0;
    this.subStateEnteredAt = this.stateEnteredAt;

    /** @type {Map<string, Array<Function>>} */
    this._enterListeners = new Map();
    /** @type {Map<string, Array<Function>>} */
    this._exitListeners = new Map();
    /** @type {Array<Function>} */
    this._anyTransitionListeners = [];
    /** @type {Array<{from: string, to: string, timestamp: number}>} */
    this.transitionLog = [];
    this.maxLogEntries = 32;
  }

  /**
   * Register a callback invoked when entering `state`.
   * @param {string} state
   * @param {Function} callback
   * @returns {() => void} Unsubscribe function
   */
  on(state, callback) {
    if (!this._enterListeners.has(state)) {
      this._enterListeners.set(state, []);
    }
    this._enterListeners.get(state).push(callback);
    return () => {
      const arr = this._enterListeners.get(state);
      if (arr) {
        const idx = arr.indexOf(callback);
        if (idx !== -1) arr.splice(idx, 1);
      }
    };
  }

  /**
   * Register a callback invoked when exiting `state`.
   * @param {string} state
   * @param {Function} callback
   * @returns {() => void} Unsubscribe function
   */
  onExit(state, callback) {
    if (!this._exitListeners.has(state)) {
      this._exitListeners.set(state, []);
    }
    this._exitListeners.get(state).push(callback);
    return () => {
      const arr = this._exitListeners.get(state);
      if (arr) {
        const idx = arr.indexOf(callback);
        if (idx !== -1) arr.splice(idx, 1);
      }
    };
  }

  /**
   * Subscribe to any state transition across the machine.
   * @param {(nextState: string, fromState: string, payload: any) => void} callback
   * @returns {() => void} Unsubscribe function
   */
  onTransition(callback) {
    this._anyTransitionListeners.push(callback);
    return () => {
      const idx = this._anyTransitionListeners.indexOf(callback);
      if (idx !== -1) this._anyTransitionListeners.splice(idx, 1);
    };
  }

  /**
   * Check whether transitioning from current state to `nextState` is permitted.
   * @param {string} nextState
   * @returns {boolean}
   */
  canTransitionTo(nextState) {
    const allowed = VALID_TRANSITIONS[this.current];
    if (!allowed) return true;
    return allowed.indexOf(nextState) !== -1;
  }

  /**
   * Transition to `nextState`, invoking exit and enter hooks safely.
   * Note: transitioning from PLAYING -> PLAYING is allowed when `payload?.restart` is true.
   * @param {string} nextState
   * @param {any} [payload=null]
   * @returns {boolean}
   */
  transitionTo(nextState, payload = null) {
    if (this.current === nextState && !(payload && payload.restart)) {
      return false;
    }

    const fromState = this.current;

    // 1. Run exit callbacks for previous state
    const exitCallbacks = this._exitListeners.get(fromState);
    if (exitCallbacks) {
      for (let i = 0; i < exitCallbacks.length; i++) {
        try {
          exitCallbacks[i](nextState, payload);
        } catch (err) {
          console.error(`[StateMachine] Error in onExit(${fromState}):`, err);
        }
      }
    }

    // 2. Commit state transition
    this.previous = fromState;
    this.current = nextState;
    this.stateEnteredAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (this.transitionLog.length >= this.maxLogEntries) {
      this.transitionLog.shift();
    }
    this.transitionLog.push({
      from: fromState,
      to: nextState,
      timestamp: this.stateEnteredAt
    });

    // 3. Run enter callbacks for new state
    const enterCallbacks = this._enterListeners.get(nextState);
    if (enterCallbacks) {
      for (let i = 0; i < enterCallbacks.length; i++) {
        try {
          enterCallbacks[i](payload, fromState);
        } catch (err) {
          console.error(`[StateMachine] Error in on(${nextState}):`, err);
        }
      }
    }

    // 4. Notify global transition observers
    for (let i = 0; i < this._anyTransitionListeners.length; i++) {
      try {
        this._anyTransitionListeners[i](nextState, fromState, payload);
      } catch (err) {
        console.error('[StateMachine] Error in onTransition:', err);
      }
    }

    return true;
  }

  /**
   * Update gameplay sub-state (e.g. ACTIVE_RACE -> BOSS_ENCOUNTER).
   * @param {string} nextSubState
   */
  setSubState(nextSubState) {
    if (this.subState === nextSubState) return;
    this.subState = nextSubState;
    this.subStateEnteredAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  /**
   * Fast boolean check for current state.
   * @param {string} state
   * @returns {boolean}
   */
  is(state) {
    return this.current === state;
  }

  /**
   * Check if current state is any of up to 3 states without allocating an array.
   * @param {string} s1
   * @param {string} [s2]
   * @param {string} [s3]
   * @returns {boolean}
   */
  isAny(s1, s2, s3) {
    return this.current === s1 || this.current === s2 || this.current === s3;
  }

  /**
   * Returns seconds spent in the current top-level state.
   * @returns {number}
   */
  getElapsedSeconds() {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return Math.max(0, (now - this.stateEnteredAt) / 1000);
  }
}

export const gameState = new StateMachine();
