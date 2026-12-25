// @ts-check
/**
 * CYBERDRIVE 2099 — Race the ghost (Time Trial).
 *
 * A ghost is a run package (setup + input tape, shared/ghost.js). Before a
 * Time Trial starts, prepare() re-simulates the tape with shared/simCore.js
 * TimeTrialSim and stores the car's track position for every fixed step in
 * Float32Arrays. TimeTrialSim reconfigures the shared trackSpline singleton,
 * so prepare() MUST run before the live race configures the spline (main.js
 * calls it before trackManager.setSector) and never during a live race.
 *
 * During the race, sync() moves a translucent car along the stored path at
 * the race clock and computes the live delta (how far behind or ahead of the
 * ghost the player is at the same point of the track). sync() runs every
 * frame and allocates nothing.
 *
 * Ghost sources: your own best run per circuit and lap count (saved locally
 * when a verifiable Time Trial beats it), or a ghost downloaded from the
 * leaderboard (select()), which takes priority while it matches the race.
 */

import * as THREE from 'three';
import { TimeTrialSim, SIM_STEP, SIM_VERSION, withMutedEvents } from '../../shared/simCore.js';
import { InputTape, createStepInput } from '../../shared/inputTape.js';
import { RaceEvent, formatDelta } from '../../shared/raceRules.js';
import { makeGhost, validateGhost, ghostMatchesRace } from '../../shared/ghost.js';
import { trackSpline, createTrackFrame } from '../math/spline3d.js';
import { eventBus, Events } from '../core/eventBus.js';

export const PB_GHOSTS_KEY = 'cyberdrive_pb_ghosts';
const PB_GHOSTS_MAX = 24;
const HUD_REFRESH_SECONDS = 0.1;
const GHOST_COLOR = 0x7df9ff;
/** Opacity of the ghost: in full this far from the player's car (m), and the share left inside it. */
const GHOST_OPACITY = 0.42;
const GHOST_CLEAR_M = 9;
const GHOST_INSIDE = 0.08;
/** Lift so the hologram sits on the road like the rivals. */
const RIDE_HEIGHT = 0.45;

/** @typedef {import('../../shared/ghost.js').GhostPackage} GhostPackage */

/**
 * The ghost's path: track position after every fixed step.
 */
export class GhostTrajectory {
  /** @param {number} steps */
  constructor(steps) {
    this.s = new Float32Array(steps);
    this.d = new Float32Array(steps);
    this.h = new Float32Array(steps);
    this.length = 0;
    /** Simulated finish time of the ghost (0 if the tape did not finish). */
    this.finishMs = 0;
  }
}

/**
 * Re-simulate a ghost's tape. Changes the shared trackSpline: call only when
 * no live race is using it.
 * @param {GhostPackage} ghost
 * @returns {GhostTrajectory}
 */
export function simulateGhost(ghost) {
  const tape = InputTape.fromBase64Url(ghost.run.tape);
  const sim = new TimeTrialSim(ghost.run.setup);
  const traj = new GhostTrajectory(Math.max(1, tape.length));
  const input = createStepInput();
  withMutedEvents(() => {
    for (let i = 0; i < tape.length; i++) {
      tape.read(i, input);
      const ev = sim.step(input);
      traj.s[i] = sim.physics.s;
      traj.d[i] = sim.physics.d;
      traj.h[i] = sim.physics.h + sim.physics.rampHeight;
      traj.length = i + 1;
      if (ev & RaceEvent.FINISH) {
        traj.finishMs = sim.tracker.finishMs;
        break;
      }
    }
  });
  return traj;
}

/**
 * Your best ghost per circuit + laps, in localStorage.
 */
export class PbGhostStore {
  /** @param {Storage|null} [storage] */
  constructor(storage) {
    this.storage = storage === undefined ? safeStorage() : storage;
  }

  /** @param {number} circuitIndex @param {number} laps */
  static key(circuitIndex, laps) {
    return `${circuitIndex}:${laps}`;
  }

  /** @returns {Record<string, GhostPackage>} */
  _all() {
    try {
      const raw = JSON.parse(this.storage?.getItem(PB_GHOSTS_KEY) || '{}');
      /** @type {Record<string, GhostPackage>} */
      const out = {};
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
      for (const [k, v] of Object.entries(raw)) {
        const g = validateGhost(v);
        // A ghost of older physics cannot be rebuilt, and must not block a new one by being faster.
        if (g.ok && g.value.run.setup.simVersion !== SIM_VERSION) continue;
        if (g.ok && k === PbGhostStore.key(g.value.run.setup.circuitIndex, g.value.run.setup.laps)) out[k] = g.value;
      }
      return out;
    } catch {
      return {};
    }
  }

  /** @param {number} circuitIndex @param {number} laps @returns {GhostPackage|null} */
  get(circuitIndex, laps) {
    return this._all()[PbGhostStore.key(circuitIndex, laps)] || null;
  }

  /**
   * Keep the run if it beats the stored ghost for its circuit and laps.
   * @param {import('../../shared/protocol.js').RunPackage} run   raceSession.exportRun()
   * @param {{ name?: string, now?: number }} [meta]
   * @returns {boolean} true when saved
   */
  offer(run, meta = {}) {
    const all = this._all();
    const key = PbGhostStore.key(run.setup.circuitIndex, run.setup.laps);
    const prev = all[key];
    if (prev && prev.run.finishMs <= run.finishMs) return false;
    all[key] = makeGhost(run, { name: meta.name || 'YOUR BEST', createdAt: meta.now ?? Date.now(), source: 'pb' });
    const keys = Object.keys(all);
    if (keys.length > PB_GHOSTS_MAX) {
      keys.sort((a, b) => all[a].createdAt - all[b].createdAt);
      for (const k of keys.slice(0, keys.length - PB_GHOSTS_MAX)) if (k !== key) delete all[k];
    }
    try {
      this.storage?.setItem(PB_GHOSTS_KEY, JSON.stringify(all));
      return true;
    } catch {
      return false;
    }
  }
}

/** @returns {Storage|null} */
function safeStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * HUD readout: "GHOST // NAME  -0.42". Refreshed at most 10x a second.
 */
export class GhostDeltaHud {
  /** @param {{ doc?: Document|null, host?: () => HTMLElement|null }} [deps] */
  constructor(deps = {}) {
    this.doc = deps.doc === undefined ? (typeof document !== 'undefined' ? document : null) : deps.doc;
    this.host = deps.host || (() => (this.doc ? this.doc.getElementById('hud-overlay') || this.doc.body : null));
    /** @type {HTMLElement|null} */ this.el = null;
    /** @type {HTMLElement|null} */ this.valueEl = null;
    this._timer = 0;
    this._last = '';
  }

  /** @param {string} label */
  show(label) {
    const doc = this.doc;
    const parent = this.host();
    if (!doc || !parent) return;
    this.hide();
    const el = doc.createElement('div');
    el.className = 'ghost-delta glass-hud';
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', 'Ghost delta');
    const name = doc.createElement('span');
    name.className = 'ghost-delta-name';
    name.textContent = `GHOST // ${label}`;
    const value = doc.createElement('span');
    value.className = 'ghost-delta-value';
    value.textContent = '--';
    el.append(name, value);
    parent.appendChild(el);
    this.el = el;
    this.valueEl = value;
    this._timer = HUD_REFRESH_SECONDS;
    this._last = '';
  }

  /**
   * @param {number} dt
   * @param {number} deltaMs
   * @param {boolean} valid
   */
  tickDelta(dt, deltaMs, valid) {
    if (!this.el || !this.valueEl) return;
    this._timer += dt;
    if (this._timer < HUD_REFRESH_SECONDS) return;
    this._timer = 0;
    const text = valid ? formatDelta(deltaMs) : '--';
    if (text === this._last) return;
    this._last = text;
    this.valueEl.textContent = text;
    this.el.classList.toggle('is-ahead', valid && deltaMs < 0);
    this.el.classList.toggle('is-behind', valid && deltaMs > 0);
  }

  hide() {
    if (this.el) this.el.remove();
    this.el = null;
    this.valueEl = null;
  }
}

const _frame = createTrackFrame();
const _pos = new THREE.Vector3();
const _basis = new THREE.Matrix4();
const _back = new THREE.Vector3();

/**
 * @typedef {Object} GhostMesh
 * @property {THREE.Object3D} group
 * @property {{ uniforms: { uOpacity: { value: number } } }} [ghostMaterial]
 */

export class GhostRunner {
  /**
   * @param {{
   *   scene?: THREE.Object3D|null,
   *   pbStore?: PbGhostStore,
   *   createMesh?: (shipIndex: number, color: number) => GhostMesh,
   *   spline?: { trackToWorldSpace: Function, evaluateFrame: Function },
   *   hud?: GhostDeltaHud,
   *   bus?: typeof eventBus
   * }} [deps]
   */
  constructor(deps = {}) {
    this.scene = deps.scene || null;
    this.pbStore = deps.pbStore || new PbGhostStore();
    this.createMesh = deps.createMesh || null;
    this.spline = deps.spline || trackSpline;
    this.hud = deps.hud || new GhostDeltaHud();
    this.bus = deps.bus || eventBus;
    /** Leaderboard ghost picked by the player. @type {GhostPackage|null} */
    this.selected = null;
    /** Ghost of the prepared race. @type {GhostPackage|null} */
    this.ghost = null;
    /** @type {GhostTrajectory|null} */
    this.trajectory = null;
    /** @type {Map<number, GhostMesh>} */
    this._meshes = new Map();
    /** @type {GhostMesh|null} */
    this.mesh = null;
    this.active = false;
    this.deltaMs = 0;
    this.deltaValid = false;
    this._cursor = 0;
    this._lastElapsedMs = 0;
    this._eventTimer = 0;
  }

  /**
   * Race a downloaded leaderboard ghost on its circuit (until cleared).
   * @param {GhostPackage|null} ghost
   */
  select(ghost) {
    this.selected = ghost;
  }

  /**
   * The ghost for a race config: the selected leaderboard ghost, else your best.
   * @param {{ modeId: string, circuitIndex: number, laps: number, customTrack?: unknown }} raceConfig
   * @returns {GhostPackage|null}
   */
  ghostFor(raceConfig) {
    if (ghostMatchesRace(this.selected, raceConfig)) return this.selected;
    if (!raceConfig || raceConfig.modeId !== 'TIME_TRIAL' || raceConfig.customTrack) return null;
    const pb = this.pbStore.get(raceConfig.circuitIndex, raceConfig.laps);
    return ghostMatchesRace(pb, raceConfig) ? pb : null;
  }

  /**
   * Precompute the ghost path for the coming race. Call BEFORE the live race
   * configures trackSpline (it re-simulates on the shared spline).
   * @param {{ modeId: string, circuitIndex: number, laps: number, customTrack?: unknown }} raceConfig
   * @returns {boolean} whether a ghost will race
   */
  prepare(raceConfig) {
    this.stop();
    this.ghost = null;
    this.trajectory = null;
    const ghost = this.ghostFor(raceConfig);
    if (!ghost) return false;
    try {
      const traj = simulateGhost(ghost);
      if (traj.length < 2) return false;
      this.ghost = ghost;
      this.trajectory = traj;
      return true;
    } catch (err) {
      console.warn('[GhostRunner] could not rebuild ghost:', err);
      return false;
    }
  }

  /** Show the ghost car and delta readout once the race has been set up. */
  begin() {
    if (!this.ghost || !this.trajectory) return;
    this.active = true;
    this._cursor = 0;
    this.deltaMs = 0;
    this.deltaValid = false;
    this._lastElapsedMs = 0;
    this._eventTimer = 0;
    const ship = this.ghost.run.setup.shipIndex;
    if (this.createMesh && this.scene) {
      let mesh = this._meshes.get(ship) || null;
      if (!mesh) {
        mesh = this.createMesh(ship, GHOST_COLOR);
        this._meshes.set(ship, mesh);
      }
      this.mesh = mesh;
      mesh.group.visible = true;
      if (mesh.group.parent !== this.scene) this.scene.add(mesh.group);
    }
    this.hud.show(this.ghost.name || (this.ghost.source === 'pb' ? 'YOUR BEST' : 'LEADERBOARD'));
    this._place(0);
  }

  /**
   * Per frame: move the ghost to the race clock and update the live delta.
   * Allocation-free.
   * @param {number} dt         frame time (s)
   * @param {number} elapsedMs  race clock (0 until GO)
   * @param {number} playerS    player progress along the spline
   */
  sync(dt, elapsedMs, playerS) {
    if (!this.active || !this.trajectory) return;
    this._fade(this._place(elapsedMs) - playerS);
    this._computeDelta(elapsedMs, playerS);
    this.hud.tickDelta(dt, this.deltaMs, this.deltaValid);
    this._eventTimer += dt;
    if (this.deltaValid && this._eventTimer >= HUD_REFRESH_SECONDS) {
      this._eventTimer = 0;
      this.bus.emit(Events.GHOST_DELTA_UPDATE, this.deltaMs / 1000);
    }
  }

  /** @param {number} elapsedMs @returns {number} how far along the road the ghost is (m) */
  _place(elapsedMs) {
    const traj = /** @type {GhostTrajectory} */ (this.trajectory);
    const mesh = this.mesh;
    if (!mesh) return Infinity;
    // Step i is complete at (i + 1) * SIM_STEP seconds of race time.
    const f = elapsedMs / 1000 / SIM_STEP - 1;
    if (f >= traj.length - 1 + 30) {
      mesh.group.visible = false; // half a second after the ghost's last step
      return Infinity;
    }
    mesh.group.visible = true;
    const i0 = Math.max(0, Math.min(traj.length - 1, Math.floor(f)));
    const i1 = Math.min(traj.length - 1, i0 + 1);
    const k = f <= 0 ? 0 : Math.min(1, f - i0);
    const s = traj.s[i0] + (traj.s[i1] - traj.s[i0]) * k;
    const d = traj.d[i0] + (traj.d[i1] - traj.d[i0]) * k;
    const h = traj.h[i0] + (traj.h[i1] - traj.h[i0]) * k;
    this.spline.evaluateFrame(s, _frame);
    this.spline.trackToWorldSpace(s, d, h - _frame.rampHeight, _pos);
    mesh.group.position.copy(_pos).addScaledVector(_frame.normal, RIDE_HEIGHT);
    _back.copy(_frame.tangent).negate();
    _basis.makeBasis(_frame.binormal, _frame.normal, _back);
    mesh.group.quaternion.setFromRotationMatrix(_basis);
    return s;
  }

  /**
   * Its light adds to the car it drives through: fade it there, or both burn out to white.
   * @param {number} ahead metres between the ghost and the player
   */
  _fade(ahead) {
    const opacity = this.mesh?.ghostMaterial?.uniforms.uOpacity;
    if (opacity) opacity.value = GHOST_OPACITY * Math.max(GHOST_INSIDE, Math.min(1, Math.abs(ahead) / GHOST_CLEAR_M));
  }

  /**
   * delta = race clock now - ghost's time at the player's track position
   * (positive: behind the ghost).
   * @param {number} elapsedMs
   * @param {number} playerS
   */
  _computeDelta(elapsedMs, playerS) {
    const traj = /** @type {GhostTrajectory} */ (this.trajectory);
    if (elapsedMs <= 0 || traj.length < 2 || playerS <= traj.s[0]) {
      this.deltaValid = false;
      return;
    }
    if (playerS > traj.s[traj.length - 1]) {
      // past the ghost's last point: compare with its finish
      this.deltaMs = elapsedMs - (traj.finishMs || traj.length * SIM_STEP * 1000);
      this.deltaValid = true;
      return;
    }
    let j = this._cursor;
    if (j >= traj.length || traj.s[j] > playerS) j = 0; // player went backwards: rescan
    while (j < traj.length - 1 && traj.s[j + 1] < playerS) j++;
    this._cursor = j;
    const s0 = traj.s[j];
    const s1 = traj.s[Math.min(traj.length - 1, j + 1)];
    const k = s1 > s0 ? Math.min(1, Math.max(0, (playerS - s0) / (s1 - s0))) : 0;
    const ghostMs = (j + 1 + k) * SIM_STEP * 1000;
    this.deltaMs = elapsedMs - ghostMs;
    this.deltaValid = true;
  }

  /** Hide the ghost and its readout (race over, quit, restart). */
  stop() {
    this.active = false;
    this.deltaValid = false;
    if (this.mesh) {
      this.mesh.group.visible = false;
      if (this.mesh.group.parent) this.mesh.group.parent.remove(this.mesh.group);
    }
    this.mesh = null;
    this.hud.hide();
  }

  /**
   * After a race: keep a verifiable Time Trial as your PB ghost if it is faster.
   * @param {{ verifiable?: boolean, modeId?: string }|null} result
   * @param {import('../../shared/protocol.js').RunPackage|null} run   raceSession.exportRun()
   * @param {string} [name]
   */
  offerPersonalBest(result, run, name) {
    if (!result || !result.verifiable || !run) return false;
    return this.pbStore.offer(run, { name: name || 'YOUR BEST' });
  }
}
