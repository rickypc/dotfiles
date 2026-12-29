import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { hasExactKeys, isRecord } from '../../../../scripts/evals/engine/shared.js';

describe('shared properties', () => {
  test('hasExactKeys accepts the keys of the object in any order', async () => {
    await fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.anything()), (value) =>
        expect(hasExactKeys(value, Object.keys(value).reverse())).toBe(true),
      ),
    );
  });
  test('hasExactKeys rejects an extra key', async () => {
    await fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.anything()), (value) =>
        expect(hasExactKeys(value, [...Object.keys(value), 'extra-key-not-present'])).toBe(false),
      ),
    );
  });
  test.each([
    { name: 'null', value: fc.constant(null) },
    { name: 'arrays', value: fc.array(fc.anything()) },
    { name: 'strings', value: fc.string() },
    { name: 'numbers', value: fc.double() },
    { name: 'booleans', value: fc.boolean() },
  ])('isRecord is false for $name', async ({ value }) => {
    await fc.assert(fc.property(value, (candidate) => expect(isRecord(candidate)).toBe(false)));
  });
});
