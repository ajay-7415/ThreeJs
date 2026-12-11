// @ts-check
/**
 * CYBERDRIVE 2099 — Editor Undo/Redo Command Stack
 *
 * - Commands are plain objects with do()/undo(); the stack applies `do` itself on execute.
 * - Consecutive commands with the same `mergeKey` (e.g. dragging one control point) are
 *   merged into one undo step through the earlier command's `merge(next)`, until
 *   `sealMerge()` is called (pointer-up) or anything else happens in between.
 * - `maxDepth` caps history; the oldest steps are dropped first.
 * - `dirty` compares the current position with the last `markSaved()`, so undoing back to
 *   the saved state makes the document clean again.
 * - Listeners receive a state snapshot after every change; a throwing listener is isolated.
 * - A command that throws in do/undo leaves the stack unchanged and the error propagates.
 *
 * Pure logic: no DOM, no Three.js.
 */

/**
 * @typedef {object} Command
 * @property {string} [label] Shown in the UI ("Move point 4").
 * @property {() => void} do Apply the change. Called again on redo.
 * @property {() => void} undo Revert the change.
 * @property {string} [mergeKey] Commands with equal keys may merge while the merge is open.
 * @property {(next: Command) => boolean} [merge] Absorb `next` (already applied) into this
 *   command so one undo reverts both. Return false to refuse.
 *
 * @typedef {object} CommandStackState
 * @property {boolean} canUndo
 * @property {boolean} canRedo
 * @property {boolean} dirty
 * @property {string | null} undoLabel
 * @property {string | null} redoLabel
 * @property {number} undoDepth
 * @property {number} redoDepth
 *
 * @typedef {(state: CommandStackState, reason: 'execute'|'merge'|'undo'|'redo'|'clear'|'save') => void} ChangeListener
 */

/** Saved position that can no longer be reached (trimmed away or branched off). */
const UNREACHABLE = -1;

export class CommandStack {
  /**
   * @param {{maxDepth?: number, onError?: (err: unknown) => void}} [opts]
   *   onError receives errors thrown by listeners (default: console.error).
   */
  constructor(opts = {}) {
    const depth = opts.maxDepth === undefined ? 200 : opts.maxDepth;
    if (!Number.isInteger(depth) || depth < 1) throw new RangeError('maxDepth must be a positive integer');
    this.maxDepth = depth;
    /** @type {Command[]} applied commands, oldest first */
    this._undo = [];
    /** @type {Command[]} undone commands, most recently undone last */
    this._redo = [];
    /** Number of applied commands at the last save. 0 = the initial document. */
    this._savedAt = 0;
    this._mergeOpen = false;
    this._busy = false;
    /** @type {Set<ChangeListener>} */
    this._listeners = new Set();
    this._onError = opts.onError || ((err) => console.error('[CommandStack] listener failed', err));
  }

  get canUndo() {
    return this._undo.length > 0;
  }

  get canRedo() {
    return this._redo.length > 0;
  }

  get dirty() {
    return this._savedAt !== this._undo.length;
  }

  /** @returns {CommandStackState} */
  getState() {
    const top = this._undo[this._undo.length - 1];
    const next = this._redo[this._redo.length - 1];
    return {
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      dirty: this.dirty,
      undoLabel: top ? top.label || null : null,
      redoLabel: next ? next.label || null : null,
      undoDepth: this._undo.length,
      redoDepth: this._redo.length
    };
  }

  /**
   * Apply a command and record it.
   * @param {Command} cmd
   * @returns {'executed' | 'merged'}
   */
  execute(cmd) {
    if (!cmd || typeof cmd.do !== 'function' || typeof cmd.undo !== 'function') {
      throw new TypeError('command needs do() and undo() functions');
    }
    this._guard(() => cmd.do());

    const top = this._undo[this._undo.length - 1];
    const canMerge = this._mergeOpen && top && cmd.mergeKey !== undefined &&
      top.mergeKey === cmd.mergeKey && typeof top.merge === 'function' &&
      // Merging into the saved step would change the saved document without moving the cursor.
      this._savedAt !== this._undo.length;
    if (canMerge && /** @type {(n: Command) => boolean} */ (top.merge)(cmd)) {
      this._redo.length = 0;
      this._emit('merge');
      return 'merged';
    }

    if (this._redo.length > 0) {
      if (this._savedAt > this._undo.length) this._savedAt = UNREACHABLE;
      this._redo.length = 0;
    }
    this._undo.push(cmd);
    if (this._undo.length > this.maxDepth) {
      this._undo.shift();
      if (this._savedAt !== UNREACHABLE) this._savedAt = this._savedAt === 0 ? UNREACHABLE : this._savedAt - 1;
    }
    this._mergeOpen = cmd.mergeKey !== undefined;
    this._emit('execute');
    return 'executed';
  }

  /** End the current merge run (call on pointer-up / end of a drag). */
  sealMerge() {
    this._mergeOpen = false;
  }

  /** @returns {boolean} false when there is nothing to undo */
  undo() {
    const cmd = this._undo[this._undo.length - 1];
    if (!cmd) return false;
    this._guard(() => cmd.undo());
    this._undo.pop();
    this._redo.push(cmd);
    this._mergeOpen = false;
    this._emit('undo');
    return true;
  }

  /** @returns {boolean} false when there is nothing to redo */
  redo() {
    const cmd = this._redo[this._redo.length - 1];
    if (!cmd) return false;
    this._guard(() => cmd.do());
    this._redo.pop();
    this._undo.push(cmd);
    this._mergeOpen = false;
    this._emit('redo');
    return true;
  }

  /** Mark the current state as saved (clears `dirty`). */
  markSaved() {
    this._savedAt = this._undo.length;
    this._mergeOpen = false;
    this._emit('save');
  }

  /**
   * Drop all history (e.g. after loading a different track). The current document
   * becomes the clean baseline unless `keepDirty` is set.
   * @param {{keepDirty?: boolean}} [opts]
   */
  clear(opts = {}) {
    const wasDirty = this.dirty;
    this._undo.length = 0;
    this._redo.length = 0;
    this._mergeOpen = false;
    this._savedAt = opts.keepDirty && wasDirty ? UNREACHABLE : 0;
    this._emit('clear');
  }

  /**
   * @param {ChangeListener} listener
   * @returns {() => void} unsubscribe
   */
  onChange(listener) {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  /** @param {() => void} fn */
  _guard(fn) {
    if (this._busy) throw new Error('CommandStack is not re-entrant: do not execute/undo/redo from inside a command');
    this._busy = true;
    try {
      fn();
    } finally {
      this._busy = false;
    }
  }

  /** @param {'execute'|'merge'|'undo'|'redo'|'clear'|'save'} reason */
  _emit(reason) {
    if (this._listeners.size === 0) return;
    const state = this.getState();
    for (const l of Array.from(this._listeners)) {
      try {
        l(state, reason);
      } catch (err) {
        this._onError(err);
      }
    }
  }
}

/**
 * Helper for the common "set a value" command with drag merging: one undo step for a
 * whole drag, restoring the value from before the drag started.
 * @template T
 * @param {{label?: string, mergeKey?: string, get: () => T, set: (v: T) => void, value: T}} spec
 * @returns {Command}
 */
export function createSetCommand(spec) {
  const before = spec.get();
  let after = spec.value;
  /** @type {Command & {_after: () => T}} */
  const cmd = {
    label: spec.label,
    mergeKey: spec.mergeKey,
    do: () => spec.set(after),
    undo: () => spec.set(before),
    _after: () => after,
    merge(next) {
      const n = /** @type {Command & {_after?: () => T}} */ (next);
      if (typeof n._after !== 'function') return false;
      after = n._after();
      return true;
    }
  };
  return cmd;
}
