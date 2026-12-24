// @ts-check
/**
 * CYBERDRIVE 2099 — Recognises a run that was copied from another one.
 *
 * Ghosts are public setups + tapes, so anyone can send a downloaded one back as their own. It
 * re-simulates perfectly, because it is a real run, only not theirs. Two drivers never hold the
 * same inputs for the same number of steps in the same order, so tapes are compared as sequences
 * of holds. Editing, shifting or padding a copy changes a few holds and leaves the rest in order.
 */

/** Holds that differ by this much still count as the same (steps): a copy may be retimed. */
const HOLD_TOLERANCE = 2;
/** Only the start of a tape is compared, which bounds the work (holds). */
const MAX_HOLDS = 300;
/** With fewer holds there is too little driving to tell whose it is. */
const MIN_HOLDS = 16;
/**
 * Share of equal holds that makes a copy. Measured on 1770 pairs each of independent scripted
 * keyboard and analog runs: at most 0.75. Copies with dropped, doubled or added steps: at least 0.97.
 */
export const COPY_LIKENESS = 0.9;

/** @typedef {{ input: Int32Array, steps: Int32Array, count: number }} Holds */

/**
 * @param {import('../shared/inputTape.js').InputTape} tape
 * @returns {Holds}
 */
export function tapeHolds(tape) {
  const input = new Int32Array(MAX_HOLDS);
  const steps = new Int32Array(MAX_HOLDS);
  let count = 0;
  for (let i = 0; i < tape.length && count < MAX_HOLDS; count++) {
    const start = i;
    while (i < tape.length && tape.steer[i] === tape.steer[start] && tape.flags[i] === tape.flags[start]) i++;
    input[count] = tape.steer[start] * 256 + tape.flags[start];
    steps[count] = i - start;
  }
  return { input, steps, count };
}

/**
 * Whether the longest common subsequence covers COPY_LIKENESS of the shorter sequence.
 * Such a match can only leave out a few holds, so only cells near the diagonal are computed.
 * @param {Holds} a
 * @param {Holds} b
 */
export function isCopy(a, b) {
  const [short, long] = a.count <= b.count ? [a, b] : [b, a];
  if (short.count < MIN_HOLDS) return false;
  const needed = Math.ceil(short.count * COPY_LIKENESS);
  const behind = short.count - needed;
  const ahead = long.count - needed;
  let above = new Int32Array(long.count + 1);
  let row = new Int32Array(long.count + 1);
  for (let i = 0; i < short.count; i++) {
    const from = Math.max(0, i - behind);
    const to = Math.min(long.count, i + ahead + 1);
    row[from] = above[from];
    for (let j = from; j < to; j++) {
      const same = short.input[i] === long.input[j] && Math.abs(short.steps[i] - long.steps[j]) <= HOLD_TOLERANCE;
      row[j + 1] = same ? above[j] + 1 : Math.max(above[j + 1], row[j]);
    }
    if (row[to] + short.count - 1 - i < needed) return false;
    if (to < long.count) row[to + 1] = row[to]; // the next row's band reaches one cell further
    [above, row] = [row, above];
  }
  return above[long.count] >= needed;
}
