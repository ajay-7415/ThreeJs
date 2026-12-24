/** JSON can hold objects that cannot be turned into text. Validators answer with an error, they never throw. */
import { describe, it, expect } from 'vitest';
import { validateSubmitRun } from '../shared/protocol.js';
import { validateGhost } from '../shared/ghost.js';
import { sanitizeRunSetup } from '../shared/simCore.js';

const hostile = JSON.parse('{"toString":1}');

describe('a version that cannot be printed', () => {
  it.each([
    ['submission', () => validateSubmitRun({ v: hostile })],
    ['ghost', () => validateGhost({ format: 'cyberdrive-ghost', v: hostile })],
    ['run setup', () => sanitizeRunSetup({ simVersion: hostile })]
  ])('is an ordinary error in a %s', (_, validate) => {
    expect(validate()).toMatchObject({ ok: false, error: expect.stringContaining('unsupported') });
  });
});
