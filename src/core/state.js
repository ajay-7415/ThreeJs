/**
 * CYBERDRIVE 2099 - Game State Machine
 * GEMINI.md §2 Standard: Explicit state transitions with owned enter/exit lifecycles.
 */

export const GameState = {
  BOOT: 'BOOT',
  LOADING: 'LOADING',
  MENU: 'MENU',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  GAMEOVER: 'GAMEOVER'
};

class StateMachine {
  constructor() {
    this.current = GameState.BOOT;
    this.previous = null;
    this._listeners = new Map();
  }

  on(state, callback) {
    if (!this._listeners.has(state)) {
      this._listeners.set(state, []);
    }
    this._listeners.get(state).push(callback);
    return () => {
      const arr = this._listeners.get(state);
      if (arr) {
        const idx = arr.indexOf(callback);
        if (idx !== -1) arr.splice(idx, 1);
      }
    };
  }

  transitionTo(nextState, payload = null) {
    if (this.current === nextState) return;

    const fromState = this.current;
    this.previous = fromState;
    this.current = nextState;

    // Trigger enter callback for the new state
    const callbacks = this._listeners.get(nextState);
    if (callbacks) {
      for (let i = 0; i < callbacks.length; i++) {
        callbacks[i](payload, fromState);
      }
    }
  }

  is(state) {
    return this.current === state;
  }
}

export const gameState = new StateMachine();
