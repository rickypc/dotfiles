import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { sha256Hex } from '../../../../scripts/evals/engine/seal.js';

describe('sha256Hex properties', () => {
  test('is deterministic and 64 hex characters for any string', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) => {
        expect(sha256Hex(text)).toMatch(/^[0-9a-f]{64}$/u);
        expect(sha256Hex(text)).toBe(sha256Hex(text));
      }),
    );
  });
  test('distinct strings give distinct digests', async () => {
    await fc.assert(
      fc.property(fc.string(), fc.string({ minLength: 1 }), (left, suffix) =>
        expect(sha256Hex(left)).not.toBe(sha256Hex(left + suffix)),
      ),
    );
  });
});
