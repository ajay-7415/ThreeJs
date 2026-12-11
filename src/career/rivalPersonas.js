// @ts-check
/**
 * CYBERDRIVE 2099 — Rival Personas (career layer over CONFIG.AI_RIVALS).
 * Adds to each existing rival (skill, aggression and quotes stay in
 * constants.js) an archetype, a grudge meter that rises when the player rams
 * or overtakes them, grudge-driven aggression, and pre-race / post-race comm
 * lines picked deterministically from (seed, rival, context).
 * All lines are original writing.
 */

import { CONFIG } from '../config/constants.js';
import { CIRCUIT_REGISTRY } from '../track/circuitRegistry.js';
import { PLAYER_ID, deepFreeze, hashString, isPlainObject, isSafeKey, toCount, toNum } from './careerUtil.js';

/**
 * @typedef {'champion'|'phantom'|'showboat'|'bruiser'|'technician'|'hothead'|'saboteur'|'machine'} Archetype
 */

/**
 * @typedef {'pre_race'|'pre_race_heated'|'pre_race_nemesis'|'post_ahead'|'post_behind'|'post_rammed'} CommContext
 */

/**
 * @typedef {Object} RivalPersona
 * @property {string} rivalId                 CONFIG.AI_RIVALS id.
 * @property {Archetype} archetype
 * @property {number} temper                  Multiplier on grudge gained from rams.
 * @property {number} pride                   Multiplier on grudge gained from overtakes.
 * @property {number} forgiveness             Grudge lost after every race.
 * @property {number} grudgeAggressionGain    Extra aggression at grudge 100.
 * @property {Partial<Record<CommContext, string>>} signature  Persona-only lines.
 */

/**
 * @typedef {Object} CommLine
 * @property {string} rivalId
 * @property {string} callsign
 * @property {string} name
 * @property {CommContext} context
 * @property {string} text
 */

export const COMM_CONTEXTS = /** @type {const} */ ([
  'pre_race',
  'pre_race_heated',
  'pre_race_nemesis',
  'post_ahead',
  'post_behind',
  'post_rammed'
]);

export const GRUDGE_TUNING = deepFreeze({
  MAX: 100,
  /** Grudge per ram, times persona temper. */
  RAM_GAIN: 12,
  /** Grudge per overtake, times persona pride. */
  OVERTAKE_GAIN: 3,
  /** Grudge relieved when the rival finishes ahead of the player. */
  RELIEF_WHEN_AHEAD: 6,
  /** Thresholds for heated / nemesis comm lines. */
  HEATED: 35,
  NEMESIS: 70
});

/** @type {Readonly<Record<Archetype, Record<CommContext, string[]>>>} */
export const ARCHETYPE_LINES = deepFreeze({
  champion: {
    pre_race: ['Pole position is a habit, not a goal.', 'Stay in my mirrors. It is the best view you will get.'],
    pre_race_heated: ['You have been getting close. Close is still second.', 'I noticed you last race. That was a mistake on your part.'],
    pre_race_nemesis: ['This grid has one problem and it wears your colours.', 'Tonight I stop racing the field and start racing you.'],
    post_ahead: ['Order restored.', 'Good effort. Same result.'],
    post_behind: ['Enjoy it. I will be studying every metre of that lap.', 'One race. Do not frame it.'],
    post_rammed: ['Contact is what drivers do when they run out of talent.', 'Touch my car again and the stewards will be the least of your worries.']
  },
  phantom: {
    pre_race: ['You will hear me before you see me. Then you will not hear me either.', 'Lights out. Lights off.'],
    pre_race_heated: ['I have been watching your racing line. It has holes.', 'Every time you pass me, I learn something.'],
    pre_race_nemesis: ['I keep a file on you now. It is getting thick.', 'Tonight you will check your mirrors and find nothing. That is me.'],
    post_ahead: ['Gone before you blinked.', 'You chased a shadow all race.'],
    post_behind: ['Interesting. I will remember that move.', 'You found me. Do not get used to it.'],
    post_rammed: ['You hit what you could not catch. Typical.', 'Paint scratches fade. My memory does not.']
  },
  showboat: {
    pre_race: ['Cameras on me, please. You will want the replay.', 'I race for the highlight reel, not the points.'],
    pre_race_heated: ['You stole my highlight last time. I want it back.', 'Everybody came to watch me, and you keep stealing the shot.'],
    pre_race_nemesis: ['This one is personal, and personal makes great footage.', 'I have a whole new move saved just for you.'],
    post_ahead: ['Did you get that on camera? Tell me you got that.', 'Style and the result. Greedy, I know.'],
    post_behind: ['You won, sure. But who looked better doing it?', 'Fine, your highlight. The next one is mine.'],
    post_rammed: ['You dented my best side!', 'Rubbing is racing, but that was just rude.']
  },
  bruiser: {
    pre_race: ['Leave a gap and I will fill it. With you in it.', 'I do not brake for anyone. Plan around that.'],
    pre_race_heated: ['Think you are tough? Pull alongside and find out.', 'My bumper remembers your car.'],
    pre_race_nemesis: ['I bolted on extra front plating just for you.', 'No racing line tonight. Just you and me.'],
    post_ahead: ['Pushed through like the wall was not there.', 'Heavy beats fast. Write it down.'],
    post_behind: ['Lucky you stayed out of reach.', 'Next time I will be closer. Much closer.'],
    post_rammed: ['Oh, you want to trade hits? Good. I was hoping.', 'That tickled. My turn next race.']
  },
  technician: {
    pre_race: ['Tyre temperatures nominal. Your chances are not.', 'I have simulated this race four hundred times.'],
    pre_race_heated: ['Your overtakes are skewing my models. Please stop.', 'Variance detected. The variance is you.'],
    pre_race_nemesis: ['I built an entire setup sheet around beating you.', 'Every sector, every apex. I have your numbers.'],
    post_ahead: ['Executed to plan.', 'Clean inputs, clean result.'],
    post_behind: ['Recalibrating. Expect a different outcome next time.', 'Fair. Your exit speed was better. I will fix mine.'],
    post_rammed: ['That contact cost me three tenths and a sensor.', 'Unforced contact. Filed under reckless.']
  },
  hothead: {
    pre_race: ['I was born on the throttle. Try and keep up!', 'Today I win or I break something trying!'],
    pre_race_heated: ['You! I have not forgotten last race!', 'Stay off my line or we have a problem!'],
    pre_race_nemesis: ['I dream about passing you. Tonight the dream comes true!', 'Every lap tonight, I am coming for you!'],
    post_ahead: ['Yes! Did you see that?!', 'Ha! Not today!'],
    post_behind: ['Argh! I want a rematch, right now!', 'That one should have been mine!'],
    post_rammed: ['Are you blind?! I was right there!', 'You will pay for that one, I swear it!']
  },
  saboteur: {
    pre_race: ['I left a few surprises out there. Mind your step.', 'Fair racing is overrated. Winning is not.'],
    pre_race_heated: ['Funny how things keep going wrong around you, eh?', 'Every mine I drop has your number scratched on it.'],
    pre_race_nemesis: ['I saved my nastiest toys for you.', 'Tonight the road gets very crowded behind me.'],
    post_ahead: ['Shame about all that debris you hit.', 'Messy race. My favourite kind.'],
    post_behind: ['You dodged them all? Annoying.', 'Enjoy the win. Check your car for souvenirs.'],
    post_rammed: ['You hit me? Bold. Very bold.', 'Keep that up and you will find out what is in my cargo bay.']
  },
  machine: {
    pre_race: ['RACE PROTOCOL LOADED. OUTCOME PROJECTION: FAVOURABLE.', 'SYSTEMS NOMINAL. COMMENCING PURSUIT.'],
    pre_race_heated: ['THREAT PRIORITY RAISED FOR YOUR VEHICLE.', 'ADAPTIVE ROUTINE UPDATED WITH YOUR LAST RACE.'],
    pre_race_nemesis: ['PRIMARY TARGET DESIGNATED. ALL OTHER RIVALS DEPRIORITISED.', 'OBJECTIVE REWRITTEN: FINISH AHEAD OF YOU.'],
    post_ahead: ['OUTCOME MATCHES PROJECTION.', 'VICTORY CONDITION SATISFIED.'],
    post_behind: ['OUTCOME OUTSIDE PROJECTION. RETRAINING.', 'DEFEAT LOGGED. ERROR WILL NOT REPEAT.'],
    post_rammed: ['COLLISION DETECTED. HOSTILITY INDEX INCREASED.', 'CHASSIS INTEGRITY REDUCED. RETALIATION PERMITTED.']
  }
});

/** @type {ReadonlyArray<RivalPersona>} */
export const RIVAL_PERSONAS = deepFreeze([
  {
    rivalId: 'ai_01', archetype: 'champion', temper: 0.8, pride: 1.4, forgiveness: 6, grudgeAggressionGain: 0.12,
    signature: { pre_race: '{circuit} owes me a lap record. I am here to collect.', post_ahead: 'Zero mistakes. Zero gap closed. Zero chance.' }
  },
  {
    rivalId: 'ai_02', archetype: 'phantom', temper: 0.9, pride: 1.2, forgiveness: 5, grudgeAggressionGain: 0.1,
    signature: { pre_race: '{circuit} after dark is my favourite hiding place.', post_ahead: 'Did you even see my tail lights?' }
  },
  {
    rivalId: 'ai_03', archetype: 'showboat', temper: 0.8, pride: 1.0, forgiveness: 10, grudgeAggressionGain: 0.08,
    signature: { pre_race: 'The hairpins at {circuit} were built for my drift angle.', post_ahead: 'Full sideways, full points!' }
  },
  {
    rivalId: 'ai_04', archetype: 'bruiser', temper: 1.6, pride: 0.6, forgiveness: 4, grudgeAggressionGain: 0.15,
    signature: { pre_race: '{circuit} has narrow tunnels. Perfect for me.', post_ahead: 'Six wheels, zero apologies.' }
  },
  {
    rivalId: 'ai_05', archetype: 'technician', temper: 1.0, pride: 0.9, forgiveness: 9, grudgeAggressionGain: 0.06,
    signature: { pre_race: 'My setup for {circuit} is already locked in.', post_ahead: 'Ideal line, ideal result.' }
  },
  {
    rivalId: 'ai_06', archetype: 'hothead', temper: 1.5, pride: 1.3, forgiveness: 7, grudgeAggressionGain: 0.18,
    signature: { pre_race: '{circuit}! I love this place! I will own it!', post_ahead: 'Open wheels, open throttle, open trophy cabinet!' }
  },
  {
    rivalId: 'ai_07', archetype: 'bruiser', temper: 1.4, pride: 0.8, forgiveness: 6, grudgeAggressionGain: 0.14,
    signature: { pre_race: 'My supercharger is whining for {circuit}. So am I.', post_ahead: 'Traded paint, took the points.' }
  },
  {
    rivalId: 'ai_08', archetype: 'technician', temper: 0.9, pride: 0.8, forgiveness: 12, grudgeAggressionGain: 0.05,
    signature: { pre_race: 'Jump trajectories for {circuit} calculated.', post_ahead: 'Shield at ninety-eight percent. Position: ahead of you.' }
  },
  {
    rivalId: 'ai_09', archetype: 'saboteur', temper: 1.3, pride: 1.0, forgiveness: 3, grudgeAggressionGain: 0.16,
    signature: { pre_race: 'Know what makes {circuit} fun? Shrapnel.', post_ahead: 'Nobody finished clean. Except me.' }
  },
  {
    rivalId: 'ai_10', archetype: 'showboat', temper: 0.7, pride: 1.1, forgiveness: 10, grudgeAggressionGain: 0.08,
    signature: { pre_race: 'The upper skyway at {circuit} is mine. Take the low road.', post_ahead: 'I could see you from up on the skyway!' }
  },
  {
    rivalId: 'ai_11', archetype: 'machine', temper: 1.0, pride: 1.0, forgiveness: 8, grudgeAggressionGain: 0.1,
    signature: { pre_race: 'TRACK MAP {circuit} LOADED.', post_ahead: 'PROBABILITY OF YOUR DEFEAT WAS HIGH. CONFIRMED.' }
  }
]);

const RIVAL_DEFS = new Map(CONFIG.AI_RIVALS.map((r) => [r.id, r]));
const PERSONAS = new Map(RIVAL_PERSONAS.map((p) => [p.rivalId, p]));

/** @typedef {Record<string, number>} GrudgeMap */

/**
 * @param {string} rivalId
 * @returns {RivalPersona|null}
 */
export function getPersona(rivalId) {
  return PERSONAS.get(rivalId) || null;
}

/**
 * A grudge map with every rival at 0.
 * @returns {GrudgeMap}
 */
export function createGrudgeMap() {
  /** @type {GrudgeMap} */
  const out = {};
  for (const id of RIVAL_DEFS.keys()) out[id] = 0;
  return out;
}

/**
 * Copy only known rival ids with grudges clamped to [0, MAX].
 * @param {unknown} raw
 * @returns {GrudgeMap}
 */
export function sanitizeGrudges(raw) {
  const out = createGrudgeMap();
  if (!isPlainObject(raw)) return out;
  for (const id of Object.keys(out)) {
    if (Object.prototype.hasOwnProperty.call(raw, id)) out[id] = toNum(raw[id], 0, GRUDGE_TUNING.MAX, 0);
  }
  return out;
}

/**
 * Read a per-rival counter from an untrusted map.
 * @param {unknown} map
 * @param {string} rivalId
 * @returns {number}
 */
function counterFor(map, rivalId) {
  if (!isPlainObject(map) || !isSafeKey(rivalId) || !Object.prototype.hasOwnProperty.call(map, rivalId)) return 0;
  return toCount(map[rivalId]);
}

/**
 * True when the rival finished ahead of the player (or the player did not finish).
 * @param {unknown} finishOrder
 * @param {string} rivalId
 * @returns {boolean|null} null when the order does not include the rival
 */
function rivalFinishedAhead(finishOrder, rivalId) {
  if (!Array.isArray(finishOrder)) return null;
  const r = finishOrder.indexOf(rivalId);
  if (r < 0) return null;
  const p = finishOrder.indexOf(PLAYER_ID);
  return p < 0 || r < p;
}

/**
 * Update grudges after a race: decay by forgiveness, then add rams × temper
 * and overtakes × pride, minus relief if the rival beat the player.
 * Pure: returns a new map plus the per-rival change.
 * @param {GrudgeMap} grudges
 * @param {Pick<import('./careerState.js').RaceResult, 'ramsByRival'|'overtakesByRival'|'finishOrder'>} result
 * @returns {{ grudges: GrudgeMap, deltas: Record<string, number> }}
 */
export function applyRaceToGrudges(grudges, result) {
  const before = sanitizeGrudges(grudges);
  /** @type {GrudgeMap} */
  const next = {};
  /** @type {Record<string, number>} */
  const deltas = {};
  const r = isPlainObject(result) ? result : {};
  for (const id of Object.keys(before)) {
    const persona = /** @type {RivalPersona} */ (PERSONAS.get(id));
    let g = Math.max(0, before[id] - persona.forgiveness);
    g += counterFor(r.ramsByRival, id) * GRUDGE_TUNING.RAM_GAIN * persona.temper;
    g += counterFor(r.overtakesByRival, id) * GRUDGE_TUNING.OVERTAKE_GAIN * persona.pride;
    if (rivalFinishedAhead(r.finishOrder, id) === true) g -= GRUDGE_TUNING.RELIEF_WHEN_AHEAD;
    g = Math.round(Math.min(GRUDGE_TUNING.MAX, Math.max(0, g)) * 10) / 10;
    next[id] = g;
    deltas[id] = Math.round((g - before[id]) * 10) / 10;
  }
  return { grudges: next, deltas };
}

/**
 * Rival aggression for the AI grid: base aggression plus a grudge bonus, in [0, 1].
 * @param {string} rivalId
 * @param {number} grudge
 * @returns {number}
 */
export function effectiveAggression(rivalId, grudge) {
  const def = RIVAL_DEFS.get(rivalId);
  const persona = PERSONAS.get(rivalId);
  if (!def || !persona) return 0;
  const g = toNum(grudge, 0, GRUDGE_TUNING.MAX, 0);
  return Math.min(1, def.aggression + (g / GRUDGE_TUNING.MAX) * persona.grudgeAggressionGain);
}

/**
 * The rival holding the biggest grudge at or above the nemesis threshold.
 * @param {GrudgeMap} grudges
 * @returns {string|null}
 */
export function getNemesis(grudges) {
  const g = sanitizeGrudges(grudges);
  let best = null;
  let bestVal = GRUDGE_TUNING.NEMESIS - 1e-9;
  for (const id of Object.keys(g)) {
    if (g[id] > bestVal) {
      best = id;
      bestVal = g[id];
    }
  }
  return best;
}

/**
 * @param {number} grudge
 * @returns {CommContext}
 */
export function preRaceContext(grudge) {
  const g = toNum(grudge, 0, GRUDGE_TUNING.MAX, 0);
  if (g >= GRUDGE_TUNING.NEMESIS) return 'pre_race_nemesis';
  if (g >= GRUDGE_TUNING.HEATED) return 'pre_race_heated';
  return 'pre_race';
}

/**
 * @param {string} rivalId
 * @param {Pick<import('./careerState.js').RaceResult, 'ramsByRival'|'finishOrder'>} result
 * @returns {CommContext}
 */
export function postRaceContext(rivalId, result) {
  const r = isPlainObject(result) ? result : {};
  if (counterFor(r.ramsByRival, rivalId) > 0) return 'post_rammed';
  return rivalFinishedAhead(r.finishOrder, rivalId) === false ? 'post_behind' : 'post_ahead';
}

/**
 * Pick a comm line deterministically from (seed, rival, context).
 * `{circuit}` in a line is replaced by the circuit name.
 * @param {{ rivalId: string, context: CommContext, seed: string, circuitId?: string }} args
 * @returns {CommLine|null}
 */
export function pickCommLine({ rivalId, context, seed, circuitId }) {
  const def = RIVAL_DEFS.get(rivalId);
  const pool = commLinePool(rivalId, context, circuitId);
  if (!def || pool.length === 0) return null;
  const idx = hashString(`${seed}|${rivalId}|${context}|${circuitId || ''}`) % pool.length;
  return { rivalId, callsign: def.callsign, name: def.name, context, text: pool[idx] };
}

/**
 * Every line a rival can say in a context (archetype lines plus their
 * signature line), with {circuit} filled in. Empty for unknown rivals or contexts.
 * @param {string} rivalId
 * @param {CommContext} context
 * @param {string} [circuitId]
 * @returns {string[]}
 */
export function commLinePool(rivalId, context, circuitId) {
  const persona = PERSONAS.get(rivalId);
  if (!RIVAL_DEFS.has(rivalId) || !persona || !COMM_CONTEXTS.includes(context)) return [];
  const pool = [...ARCHETYPE_LINES[persona.archetype][context]];
  const sig = persona.signature[context];
  if (sig) pool.push(sig);
  const circuit = CIRCUIT_REGISTRY.find((c) => c.id === circuitId);
  const name = circuit ? circuit.name : 'THIS TRACK';
  return pool.map((line) => line.replace('{circuit}', name));
}

/**
 * @param {string} rivalId
 * @param {number} grudge
 * @param {string} seed
 * @param {string} [circuitId]
 * @returns {CommLine|null}
 */
export function pickPreRaceLine(rivalId, grudge, seed, circuitId) {
  return pickCommLine({ rivalId, context: preRaceContext(grudge), seed, circuitId });
}

/**
 * @param {string} rivalId
 * @param {Pick<import('./careerState.js').RaceResult, 'ramsByRival'|'finishOrder'|'circuitId'>} result
 * @param {string} seed
 * @returns {CommLine|null}
 */
export function pickPostRaceLine(rivalId, result, seed) {
  const circuitId = isPlainObject(result) && typeof result.circuitId === 'string' ? result.circuitId : undefined;
  return pickCommLine({ rivalId, context: postRaceContext(rivalId, result), seed, circuitId });
}

/**
 * Check that every rival has a persona and every archetype covers every context.
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validatePersonas() {
  /** @type {string[]} */
  const errors = [];
  for (const id of RIVAL_DEFS.keys()) if (!PERSONAS.has(id)) errors.push(`no persona for ${id}`);
  for (const p of RIVAL_PERSONAS) {
    if (!RIVAL_DEFS.has(p.rivalId)) errors.push(`persona for unknown rival ${p.rivalId}`);
    if (!(p.archetype in ARCHETYPE_LINES)) errors.push(`${p.rivalId}: unknown archetype ${p.archetype}`);
  }
  for (const [arch, lines] of Object.entries(ARCHETYPE_LINES)) {
    for (const ctx of COMM_CONTEXTS) {
      if (!lines[ctx] || lines[ctx].length === 0) errors.push(`${arch}: no ${ctx} lines`);
    }
  }
  return { ok: errors.length === 0, errors };
}
