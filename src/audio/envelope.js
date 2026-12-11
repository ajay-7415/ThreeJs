// @ts-check
/**
 * Click-free one-shot envelopes for the procedural synths.
 *
 * Starting a voice at full level (setValueAtTime(peak)) puts a step into the waveform,
 * which is heard as a click on every shot, chime and drum hit. A few milliseconds of
 * linear attack removes it without softening the transient.
 */

/** Attack time in seconds: long enough to kill the click, short enough to keep the punch. */
export const ATTACK_S = 0.004;

/**
 * Ramp `param` from silence to `peak`, then decay exponentially to silence at `end`.
 * @param {AudioParam} param
 * @param {number} start  context time the voice starts
 * @param {number} peak
 * @param {number} end    context time the voice is silent
 */
export function strike(param, start, peak, end) {
  param.setValueAtTime(0.0001, start);
  param.linearRampToValueAtTime(peak, start + ATTACK_S);
  param.exponentialRampToValueAtTime(0.001, Math.max(end, start + ATTACK_S * 2));
}
