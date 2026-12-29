import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { estimateDocumentTokens, signalsOf } from '../../../scripts/evals/signals.js';

const row = fc.record({
  success: fc.boolean(),
  testCase: fc.record({ description: fc.constantFrom('trigger/a', 'comprehension/b', 'other/c') }),
});
describe('signals properties', () => {
  test('estimateDocumentTokens is non-decreasing in length', async () => {
    await fc.assert(
      fc.property(fc.string(), fc.string(), (left, right) =>
        expect(estimateDocumentTokens(left + right)).toBeGreaterThanOrEqual(
          estimateDocumentTokens(left),
        ),
      ),
    );
  });
  test('signal counts never exceed their totals and the totals fit the rows', async () => {
    await fc.assert(
      fc.property(fc.array(row), fc.string(), (rows, text) => {
        const { comprehension, trigger } = signalsOf(rows, text);
        expect(trigger.passed).toBeLessThanOrEqual(trigger.total);
        expect(comprehension.passed).toBeLessThanOrEqual(comprehension.total);
        expect(trigger.total + comprehension.total).toBeLessThanOrEqual(rows.length);
      }),
    );
  });
});
