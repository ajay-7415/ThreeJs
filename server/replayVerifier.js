/**
 * CYBERDRIVE 2099 — Replay verification.
 *
 * A submitted Time Trial is only a setup plus an input tape. The server
 * re-simulates the tape with shared/simCore.js (the same code the game
 * drives the player car with) and keeps the SIMULATED finish time. A claim
 * that does not match the simulation, a tape that does not finish, or any
 * malformed input is rejected with human-readable reasons.
 */

import { sanitizeRunSetup, verifyRun, SIM_STEP } from '../shared/simCore.js';
import { InputTape } from '../shared/inputTape.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';
import { CONFIG } from '../src/config/constants.js';

/**
 * @typedef {Object} Verification
 * @property {boolean} ok
 * @property {string[]} reasons        why it was rejected (empty when ok)
 * @property {number} simulatedMs      time to store (0 when rejected)
 * @property {number} claimedMs
 * @property {string} simHash          final car state hash (determinism audit)
 * @property {import('../shared/simCore.js').RunSetup|null} setup
 * @property {string|null} circuitId
 */

/**
 * @param {import('../shared/protocol.js').RunPackage} run   structurally valid (protocol.checkRunPackage)
 * @param {Array<{ t: number, s: number }>} [checkpoints]     optional claimed trajectory
 * @returns {Verification}
 */
export function verifySubmission(run, checkpoints) {
  const claimedMs = run.finishMs;
  /** @param {string[]} reasons @returns {Verification} */
  const reject = (reasons) => ({ ok: false, reasons, simulatedMs: 0, claimedMs, simHash: '', setup: null, circuitId: null });

  const setup = sanitizeRunSetup(run.setup);
  if (!setup.ok) return reject([`invalid setup: ${setup.error}`]);
  const circuit = CIRCUIT_REGISTRY[setup.value.circuitIndex];
  if (!circuit) return reject(['unknown circuit']);
  // The physics falls back to the stock wing, so an unknown id would be ranked as a real part.
  if (!CONFIG.GARAGE_PARTS.AERO_WINGS.some((w) => w.id === setup.value.wingId)) return reject(['unknown wing']);

  let tape;
  try {
    tape = InputTape.fromBase64Url(run.tape);
  } catch (err) {
    return reject([`corrupt input tape: ${err instanceof Error ? err.message : String(err)}`]);
  }
  if (tape.length === 0) return reject(['empty input tape']);
  // A tape shorter than the claimed time cannot have produced it.
  if (tape.length * SIM_STEP * 1000 + 1000 < claimedMs) return reject(['input tape is shorter than the claimed time']);

  const res = verifyRun(setup.value, tape, { finishMs: claimedMs, checkpoints });
  if (!res.ok) {
    return { ...reject([res.reason]), simHash: res.result.stateHash, setup: setup.value, circuitId: circuit.id };
  }
  return {
    ok: true,
    reasons: [],
    simulatedMs: Math.round(res.simulatedMs),
    claimedMs,
    simHash: res.result.stateHash,
    setup: setup.value,
    circuitId: circuit.id
  };
}
