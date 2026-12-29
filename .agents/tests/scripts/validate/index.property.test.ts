import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { parseCheck } from '../../../scripts/validate/index.js';

const errorOf = (run: () => unknown): unknown => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};

const statuses = ['blocked', 'failed', 'not-applicable', 'passed'] as const;
const word = fc.stringMatching(/^[a-z]{1,8}$/u);
describe('parseCheck properties', () => {
  test('accepts every declared status and keeps the detail', async () => {
    await fc.assert(
      fc.property(
        word,
        fc.constantFrom(...statuses),
        fc.string({ minLength: 1 }),
        (name, status, detail) =>
          expect(parseCheck(`${name}:${status}:${detail}`)).toEqual({ detail, name, status }),
      ),
    );
  });
  test('throws only an Error on any string', async () => {
    await fc.assert(
      fc.property(fc.string(), (value) => {
        const error = errorOf(() => parseCheck(value));
        expect(error === undefined || error instanceof Error).toBe(true);
      }),
    );
  });
});
