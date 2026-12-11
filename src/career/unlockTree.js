// @ts-check
/**
 * CYBERDRIVE 2099 — Unlock Tree.
 * A graph gating cars (CONFIG.SHIPS), circuits (CIRCUIT_REGISTRY) and
 * weapons (CONFIG.WEAPONS) behind league progress, credits, licences and
 * other nodes. Car prices reuse CONFIG.SHIPS[].unlockCost; circuits unlock
 * at the first league whose calendar races on them, so the tree and the
 * calendar cannot disagree. validateUnlockGraph() rejects unknown
 * references, cycles and nodes that can never be unlocked.
 */

import { CONFIG, WeaponId } from '../config/constants.js';
import { CIRCUIT_REGISTRY } from '../track/circuitRegistry.js';
import { LEAGUES, LEAGUE_COUNT, firstLeagueByCircuit } from './championshipCalendar.js';
import { LicenceId, LICENCE_IDS, hasLicence } from './licenceTests.js';
import { deepFreeze } from './careerUtil.js';

/** @typedef {'car'|'circuit'|'weapon'} UnlockKind */

/**
 * @typedef {Object} UnlockRequirements
 * @property {number} league        Minimum league index reached.
 * @property {number} credits       Price paid on unlock.
 * @property {string[]} licences    Licence ids needed (bronze or better).
 * @property {string[]} nodes       Node ids that must already be unlocked.
 */

/**
 * @typedef {Object} UnlockNode
 * @property {string} id            e.g. "car:valkyrie_zero", "circuit:neo_tokyo", "weapon:phase_lance"
 * @property {UnlockKind} kind
 * @property {string|number} refId Ship id (number), circuit id or WeaponId.
 * @property {string} name
 * @property {UnlockRequirements} requires
 */

/**
 * @typedef {Object} UnlockContext
 * @property {number} leagueIndex
 * @property {number} credits
 * @property {Record<string, string>} licences
 * @property {ReadonlyArray<string>|ReadonlySet<string>} unlocked
 */

/**
 * @typedef {Object} LockReason
 * @property {'UNKNOWN'|'ALREADY_UNLOCKED'|'LEAGUE'|'LICENCE'|'PREREQ'|'CREDITS'} code
 * @property {string} message
 */

/**
 * Gates for cars beyond the free starters, keyed by CONFIG.SHIPS key.
 * Price comes from the ship's unlockCost.
 * @type {Readonly<Record<string, { league: number, licences?: string[], nodes?: string[] }>>}
 */
const CAR_GATES = deepFreeze({
  valkyrie_zero: { league: 1 },
  kitsune_driftr: { league: 1, licences: [LicenceId.DRIFT] },
  spectre_phantom: { league: 2, nodes: ['car:valkyrie_zero'] },
  juggernaut_6x6: { league: 2, licences: [LicenceId.WEAPONS] },
  seraphim_omega: { league: 3, licences: [LicenceId.AIR, LicenceId.WEAPONS], nodes: ['car:spectre_phantom'] }
});

/** Weapon gates; weapons not listed (the default loadout) start unlocked. */
const WEAPON_GATES = deepFreeze({
  [WeaponId.PULSE_MINES]: { league: 0, credits: 400, licences: [LicenceId.WEAPONS] },
  [WeaponId.HYPER_RAILGUN]: { league: 1, credits: 700 },
  [WeaponId.ARC_LIGHTNING]: { league: 2, credits: 900, nodes: [`weapon:${WeaponId.PLASMA_CANNONS.toLowerCase()}`] },
  [WeaponId.PHASE_LANCE]: { league: 3, credits: 1400, nodes: [`weapon:${WeaponId.HYPER_RAILGUN.toLowerCase()}`] }
});

/**
 * @param {Partial<UnlockRequirements>} r
 * @returns {UnlockRequirements}
 */
function req(r) {
  return { league: r.league || 0, credits: r.credits || 0, licences: [...(r.licences || [])], nodes: [...(r.nodes || [])] };
}

/** @returns {UnlockNode[]} */
function buildNodes() {
  /** @type {UnlockNode[]} */
  const nodes = [];
  for (const ship of CONFIG.SHIPS) {
    const gate = /** @type {any} */ (CAR_GATES)[ship.key];
    nodes.push({
      id: `car:${ship.key}`,
      kind: 'car',
      refId: ship.id,
      name: ship.name,
      requires: gate ? req({ ...gate, credits: ship.unlockCost }) : req({ credits: ship.unlockCost })
    });
  }
  const firstLeague = firstLeagueByCircuit();
  for (const c of CIRCUIT_REGISTRY) {
    nodes.push({
      id: `circuit:${c.id}`,
      kind: 'circuit',
      refId: c.id,
      name: c.name,
      requires: req({ league: c.id in firstLeague ? firstLeague[c.id] : LEAGUE_COUNT - 1 })
    });
  }
  for (const w of Object.values(CONFIG.WEAPONS)) {
    const gate = /** @type {any} */ (WEAPON_GATES)[w.id];
    nodes.push({ id: `weapon:${w.id.toLowerCase()}`, kind: 'weapon', refId: w.id, name: w.name, requires: req(gate || {}) });
  }
  return nodes;
}

/** @type {ReadonlyArray<UnlockNode>} */
export const UNLOCK_NODES = deepFreeze(buildNodes());

/**
 * @param {string} id
 * @param {ReadonlyArray<UnlockNode>} [nodes]
 * @returns {UnlockNode|null}
 */
export function getUnlockNode(id, nodes = UNLOCK_NODES) {
  return nodes.find((n) => n.id === id) || null;
}

/**
 * Unlock-node id for a CONFIG.SHIPS id (null for an unknown ship).
 * @param {number} shipId
 * @returns {string|null}
 */
export function nodeIdForShip(shipId) {
  const ship = CONFIG.SHIPS.find((s) => s.id === shipId);
  return ship ? `car:${ship.key}` : null;
}

/**
 * Unlock-node id for a WeaponId (null for an unknown weapon).
 * @param {string} weaponId
 * @returns {string|null}
 */
export function nodeIdForWeapon(weaponId) {
  return typeof weaponId === 'string' && Object.prototype.hasOwnProperty.call(CONFIG.WEAPONS, weaponId)
    ? `weapon:${weaponId.toLowerCase()}`
    : null;
}

/**
 * @param {UnlockRequirements} r
 * @returns {boolean}
 */
function isFree(r) {
  return r.league === 0 && r.credits === 0 && r.licences.length === 0 && r.nodes.length === 0;
}

/**
 * Nodes every new career starts with (no requirements at all).
 * @param {ReadonlyArray<UnlockNode>} [nodes]
 * @returns {string[]}
 */
export function startingUnlocks(nodes = UNLOCK_NODES) {
  return nodes.filter((n) => isFree(n.requires)).map((n) => n.id);
}

/**
 * @param {UnlockContext} ctx
 * @returns {ReadonlySet<string>}
 */
function unlockedSet(ctx) {
  const u = ctx && ctx.unlocked;
  if (u instanceof Set) return u;
  return new Set(Array.isArray(u) ? u : []);
}

/**
 * Every reason a node cannot be unlocked right now (empty = can unlock).
 * @param {string} id
 * @param {UnlockContext} ctx
 * @param {ReadonlyArray<UnlockNode>} [nodes]
 * @returns {LockReason[]}
 */
export function whyLocked(id, ctx, nodes = UNLOCK_NODES) {
  const node = getUnlockNode(id, nodes);
  if (!node) return [{ code: 'UNKNOWN', message: `unknown unlock ${id}` }];
  const unlocked = unlockedSet(ctx);
  if (unlocked.has(id)) return [{ code: 'ALREADY_UNLOCKED', message: `${node.name} is already unlocked` }];
  /** @type {LockReason[]} */
  const reasons = [];
  const r = node.requires;
  const league = ctx && typeof ctx.leagueIndex === 'number' ? ctx.leagueIndex : 0;
  if (league < r.league) {
    const name = LEAGUES[r.league] ? LEAGUES[r.league].name : `league ${r.league + 1}`;
    reasons.push({ code: 'LEAGUE', message: `reach the ${name}` });
  }
  for (const lic of r.licences) {
    if (!hasLicence(ctx && ctx.licences, lic)) reasons.push({ code: 'LICENCE', message: `earn the ${lic} licence` });
  }
  for (const pre of r.nodes) {
    if (!unlocked.has(pre)) {
      const p = getUnlockNode(pre, nodes);
      reasons.push({ code: 'PREREQ', message: `unlock ${p ? p.name : pre} first` });
    }
  }
  const credits = ctx && typeof ctx.credits === 'number' && Number.isFinite(ctx.credits) ? ctx.credits : 0;
  if (credits < r.credits) reasons.push({ code: 'CREDITS', message: `needs ${r.credits} credits (have ${Math.floor(credits)})` });
  return reasons;
}

/**
 * @param {string} id
 * @param {UnlockContext} ctx
 * @param {ReadonlyArray<UnlockNode>} [nodes]
 * @returns {boolean}
 */
export function canUnlock(id, ctx, nodes = UNLOCK_NODES) {
  return whyLocked(id, ctx, nodes).length === 0;
}

/**
 * Whether everything except the price is satisfied (used to repair saves).
 * @param {string} id
 * @param {UnlockContext} ctx
 * @param {ReadonlyArray<UnlockNode>} [nodes]
 * @returns {boolean}
 */
export function requirementsMetIgnoringCredits(id, ctx, nodes = UNLOCK_NODES) {
  return whyLocked(id, ctx, nodes).every((r) => r.code === 'CREDITS');
}

/**
 * Unlock a node. Pure: returns the new unlocked list and remaining credits.
 * @param {string} id
 * @param {UnlockContext} ctx
 * @param {ReadonlyArray<UnlockNode>} [nodes]
 * @returns {{ ok: boolean, cost: number, credits: number, unlocked: string[], reasons: LockReason[] }}
 */
export function unlock(id, ctx, nodes = UNLOCK_NODES) {
  const reasons = whyLocked(id, ctx, nodes);
  const list = [...unlockedSet(ctx)];
  const credits = ctx && typeof ctx.credits === 'number' && Number.isFinite(ctx.credits) ? ctx.credits : 0;
  if (reasons.length > 0) return { ok: false, cost: 0, credits, unlocked: list, reasons };
  const cost = /** @type {UnlockNode} */ (getUnlockNode(id, nodes)).requires.credits;
  return { ok: true, cost, credits: credits - cost, unlocked: [...list, id], reasons };
}

/**
 * Free nodes (price 0) whose requirements are now met, applied to a fixed
 * point so chains of free nodes unlock together.
 * @param {UnlockContext} ctx
 * @param {ReadonlyArray<UnlockNode>} [nodes]
 * @returns {string[]} ids newly unlockable for free
 */
export function freeUnlocksAvailable(ctx, nodes = UNLOCK_NODES) {
  const unlocked = new Set(unlockedSet(ctx));
  /** @type {string[]} */
  const added = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of nodes) {
      if (n.requires.credits !== 0 || unlocked.has(n.id)) continue;
      if (canUnlock(n.id, { ...ctx, credits: 0, unlocked }, nodes)) {
        unlocked.add(n.id);
        added.push(n.id);
        changed = true;
      }
    }
  }
  return added;
}

/**
 * Validate the graph: unique ids, known references, known licences, league
 * in range, no cycles, and every node reachable with maximum progress.
 * @param {ReadonlyArray<UnlockNode>} [nodes]
 * @returns {{ ok: boolean, errors: string[], cycles: string[][], unreachable: string[] }}
 */
export function validateUnlockGraph(nodes = UNLOCK_NODES) {
  /** @type {string[]} */
  const errors = [];
  const byId = new Map();
  for (const n of nodes) {
    if (byId.has(n.id)) errors.push(`duplicate node ${n.id}`);
    byId.set(n.id, n);
  }
  for (const n of nodes) {
    const r = n.requires;
    if (!Number.isInteger(r.league) || r.league < 0 || r.league >= LEAGUE_COUNT) errors.push(`${n.id}: league ${r.league} out of range`);
    if (!(r.credits >= 0)) errors.push(`${n.id}: bad price ${r.credits}`);
    for (const lic of r.licences) if (!LICENCE_IDS.includes(lic)) errors.push(`${n.id}: unknown licence ${lic}`);
    for (const pre of r.nodes) if (!byId.has(pre)) errors.push(`${n.id}: unknown prerequisite ${pre}`);
    const refOk =
      n.kind === 'car' ? CONFIG.SHIPS.some((s) => s.id === n.refId)
        : n.kind === 'circuit' ? CIRCUIT_REGISTRY.some((c) => c.id === n.refId)
          : n.kind === 'weapon' ? Object.prototype.hasOwnProperty.call(CONFIG.WEAPONS, n.refId) : false;
    if (!refOk) errors.push(`${n.id}: unknown ${n.kind} ${n.refId}`);
  }

  // Cycles: DFS over prerequisite edges.
  /** @type {string[][]} */
  const cycles = [];
  /** @type {Map<string, number>} 1 = on stack, 2 = done */
  const state = new Map();
  /** @type {string[]} */
  const stack = [];
  /** @param {string} id */
  const visit = (id) => {
    state.set(id, 1);
    stack.push(id);
    for (const pre of byId.get(id).requires.nodes) {
      if (!byId.has(pre)) continue;
      const s = state.get(pre);
      if (s === 1) cycles.push([...stack.slice(stack.indexOf(pre)), pre]);
      else if (s !== 2) visit(pre);
    }
    stack.pop();
    state.set(id, 2);
  };
  for (const id of byId.keys()) if (!state.has(id)) visit(id);
  for (const c of cycles) errors.push(`cycle: ${c.join(' -> ')}`);

  // Reachability with maximum progress and unlimited credits.
  /** @type {Record<string, string>} */
  const allLicences = {};
  for (const id of LICENCE_IDS) allLicences[id] = 'gold';
  const reached = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of nodes) {
      if (reached.has(n.id)) continue;
      const ctx = { leagueIndex: LEAGUE_COUNT - 1, credits: Number.MAX_SAFE_INTEGER, licences: allLicences, unlocked: reached };
      if (whyLocked(n.id, ctx, nodes).length === 0) {
        reached.add(n.id);
        changed = true;
      }
    }
  }
  const unreachable = nodes.filter((n) => !reached.has(n.id)).map((n) => n.id);
  for (const id of unreachable) errors.push(`unreachable: ${id}`);

  return { ok: errors.length === 0, errors, cycles, unreachable };
}
