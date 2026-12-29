import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  createReceipt,
  failedCheckNames,
  receiptPasses,
} from '../../../../scripts/evals/engine/receipt.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const checks = fc.uniqueArray(
  fc.record({
    detail: word,
    name: word,
    status: fc.constantFrom(
      'passed' as const,
      'failed' as const,
      'not-applicable' as const,
      'blocked' as const,
    ),
  }),
  { comparator: (left, right) => left.name === right.name, minLength: 1 },
);
const receipt = checks.map((list) => ({
  checks: list,
  matrixFingerprint: 'm',
  sourceFingerprint: 's',
  state: 'ok',
}));
describe('receipt properties', () => {
  test('receiptPasses holds exactly when no check failed or blocked', async () => {
    await fc.assert(
      fc.property(receipt, (value) =>
        expect(receiptPasses(value)).toBe(failedCheckNames(value).length === 0),
      ),
    );
  });
  test('createReceipt preserves the checks of a valid receipt', async () => {
    await fc.assert(
      fc.property(receipt, (value) => expect(createReceipt(value).checks).toEqual(value.checks)),
    );
  });
});
