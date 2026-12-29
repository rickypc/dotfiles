import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { isMatrixVerifierId } from '../../../../scripts/evals/engine/verifier.js';

describe('isMatrixVerifierId properties', () => {
  test('is true only for the known ids and never throws', async () => {
    await fc.assert(
      fc.property(fc.string(), (value) =>
        expect(isMatrixVerifierId(value)).toBe(
          value === 'source-structure' || value === 'matrix-shape',
        ),
      ),
    );
  });
  test.each([{ id: 'source-structure' }, { id: 'matrix-shape' }])('accepts $id', ({ id }) => {
    expect(isMatrixVerifierId(id)).toBe(true);
  });
});
