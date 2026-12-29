import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  capacityForCharacters,
  MAX_CONTEXT_TOKENS,
  MIN_CONTEXT_TOKENS,
} from '../../../../scripts/evals/reader/capacity.js';

const count = fc.integer({ max: 10_000_000, min: 0 });
describe('capacityForCharacters properties', () => {
  test('is non-decreasing in characters', async () => {
    await fc.assert(
      fc.property(count, count, (left, extra) =>
        expect(capacityForCharacters(left + extra)).toBeGreaterThanOrEqual(
          capacityForCharacters(left),
        ),
      ),
    );
  });
  test('stays within the minimum and maximum context tokens', async () => {
    await fc.assert(
      fc.property(count, (characters) => {
        const capacity = capacityForCharacters(characters);
        expect(capacity).toBeGreaterThanOrEqual(MIN_CONTEXT_TOKENS);
        expect(capacity).toBeLessThanOrEqual(MAX_CONTEXT_TOKENS);
      }),
    );
  });
});
