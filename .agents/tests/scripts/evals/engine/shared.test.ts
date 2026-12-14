import { describe, expect, test } from 'bun:test';
import { hasExactKeys, isRecord, readOptional } from '../../../../scripts/evals/engine/shared.js';

describe('isRecord', () => {
  test('accepts a plain object and refuses null, arrays, and primitives', () => {
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord([])).toBe(false);
    expect(isRecord('text')).toBe(false);
  });
});

describe('hasExactKeys', () => {
  test('compares the key set regardless of order', () => {
    expect(hasExactKeys({ a: 2, b: 1 }, ['a', 'b'])).toBe(true);
    expect(hasExactKeys({ a: 1 }, ['a', 'b'])).toBe(false);
    expect(hasExactKeys({ a: 1, c: 2 }, ['a', 'b'])).toBe(false);
  });
});

describe('readOptional', () => {
  test('returns the text, or undefined when the read fails', async () => {
    const present = { readFile: async () => 'text' };
    const missing = {
      readFile: async () => {
        throw new Error('ENOENT');
      },
    };
    expect(await readOptional(present, '/f')).toBe('text');
    expect(await readOptional(missing, '/f')).toBeUndefined();
  });
});
