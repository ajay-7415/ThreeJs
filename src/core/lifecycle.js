// @ts-check
/**
 * CYBERDRIVE 2099 — Listener & resource lifetimes (GEMINI.md §1.3).
 *
 * A `Lifetime` owns one AbortController. Every DOM listener registered through it
 * shares that signal, and every disposer registered with `onDispose` runs when the
 * lifetime ends. Lifetimes nest: disposing a parent disposes its children first,
 * so a scene (career hub, editor, lobby...) can tear down everything it created
 * with a single call and nothing leaks across a 30-minute session.
 *
 * Usage:
 *   const scene = appLifetime.child('editor');
 *   scene.listen(window, 'keydown', onKey);
 *   scene.onDispose(() => geometry.dispose());
 *   // later
 *   scene.dispose();
 */

let _nextId = 1;

export class Lifetime {
  /**
   * @param {string} name   Debug label (shown in diagnostics).
   * @param {Lifetime|null} [parent]
   */
  constructor(name, parent = null) {
    this.id = _nextId++;
    this.name = name;
    /** @type {Lifetime|null} */
    this.parent = parent;
    this._controller = new AbortController();
    /** @type {Array<() => void>} */
    this._disposers = [];
    /** @type {Set<Lifetime>} */
    this._children = new Set();
    this._listenerCount = 0;
    this.disposed = false;
  }

  /** The AbortSignal shared by every listener of this lifetime. */
  get signal() {
    return this._controller.signal;
  }

  /** Number of DOM listeners registered through `listen` (diagnostics). */
  get listenerCount() {
    return this._listenerCount;
  }

  /** @returns {number} live child lifetimes */
  get childCount() {
    return this._children.size;
  }

  /**
   * Add a DOM listener that is removed automatically when this lifetime ends.
   * @param {EventTarget} target
   * @param {string} type
   * @param {EventListenerOrEventListenerObject} handler
   * @param {AddEventListenerOptions} [options]
   * @returns {this}
   */
  listen(target, type, handler, options = {}) {
    if (this.disposed) {
      console.warn(`[Lifetime:${this.name}] listen('${type}') after dispose ignored.`);
      return this;
    }
    if (!target || typeof target.addEventListener !== 'function') return this;
    target.addEventListener(type, handler, { ...options, signal: this.signal });
    this._listenerCount++;
    return this;
  }

  /**
   * Register cleanup that runs (in reverse order) when this lifetime ends.
   * If the lifetime has already ended the disposer runs immediately.
   * @param {() => void} disposer
   * @returns {this}
   */
  onDispose(disposer) {
    if (this.disposed) {
      safeRun(disposer, this.name);
      return this;
    }
    this._disposers.push(disposer);
    return this;
  }

  /**
   * Track a value with a `dispose()` method (geometry, material, texture, render target).
   * @template {{ dispose: () => void }} T
   * @param {T} resource
   * @returns {T}
   */
  own(resource) {
    if (resource && typeof resource.dispose === 'function') {
      this.onDispose(() => resource.dispose());
    }
    return resource;
  }

  /**
   * setTimeout that is cancelled when the lifetime ends.
   * @param {() => void} fn
   * @param {number} ms
   * @returns {ReturnType<typeof setTimeout> | null}
   */
  timeout(fn, ms) {
    if (this.disposed) return null;
    const handle = setTimeout(fn, ms);
    this.onDispose(() => clearTimeout(handle));
    return handle;
  }

  /**
   * setInterval that is cancelled when the lifetime ends.
   * @param {() => void} fn
   * @param {number} ms
   * @returns {ReturnType<typeof setInterval> | null}
   */
  interval(fn, ms) {
    if (this.disposed) return null;
    const handle = setInterval(fn, ms);
    this.onDispose(() => clearInterval(handle));
    return handle;
  }

  /**
   * Subscribe to an emitter whose `on()` returns an unsubscribe function
   * (EventBus, StateMachine) and unsubscribe automatically.
   * @param {{ on: (...args: any[]) => (() => void) | void }} emitter
   * @param {...any} args  Arguments forwarded to `emitter.on`.
   * @returns {this}
   */
  subscribe(emitter, ...args) {
    if (this.disposed) return this;
    const off = emitter.on(...args);
    if (typeof off === 'function') this.onDispose(off);
    return this;
  }

  /**
   * Create a nested lifetime that ends no later than this one.
   * @param {string} name
   * @returns {Lifetime}
   */
  child(name) {
    const c = new Lifetime(name, this);
    if (this.disposed) {
      c.dispose();
      return c;
    }
    this._children.add(c);
    return c;
  }

  /** End the lifetime: children first, then listeners, then disposers (LIFO). Idempotent. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    for (const c of [...this._children]) c.dispose();
    this._children.clear();

    this._controller.abort();

    for (let i = this._disposers.length - 1; i >= 0; i--) {
      safeRun(this._disposers[i], this.name);
    }
    this._disposers.length = 0;

    if (this.parent) this.parent._children.delete(this);
  }

  /**
   * Snapshot of the lifetime tree for the dev overlay and error reports.
   * @returns {{ name: string, listeners: number, disposers: number, children: any[] }}
   */
  describe() {
    return {
      name: this.name,
      listeners: this._listenerCount,
      disposers: this._disposers.length,
      children: [...this._children].map((c) => c.describe())
    };
  }
}

/**
 * @param {() => void} fn
 * @param {string} owner
 */
function safeRun(fn, owner) {
  try {
    fn();
  } catch (err) {
    console.error(`[Lifetime:${owner}] disposer failed:`, err);
  }
}

/** Root lifetime for the whole page session. */
export const appLifetime = new Lifetime('app');
