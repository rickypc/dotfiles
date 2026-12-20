import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import {
  checkDocument,
  estimateTokens,
  measureDocument,
  renderReceipt,
} from '../../../scripts/validate/instruction-size.js';

const plain = fc.stringMatching(/^[a-z ]{0,40}$/u);
describe('instruction-size properties', () => {
  test('estimateTokens is non-decreasing in length', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (left, right) =>
        expect(estimateTokens(left)).toBeLessThanOrEqual(estimateTokens(left + right)),
      ),
    );
  });
  test('measureDocument counts lines additively over plain lines', () => {
    fc.assert(
      fc.property(
        fc.array(plain, { minLength: 1 }),
        fc.array(plain, { minLength: 1 }),
        (left, right) => {
          const joined = measureDocument(`${[...left, ...right].join('\n')}\n`).lines;
          expect(joined).toBe(left.length + right.length);
        },
      ),
    );
  });
  test('checkDocument passes short plain reference documents', () => {
    fc.assert(
      fc.property(plain, (text) => expect(checkDocument('doc.md', text, 'reference')).toEqual([])),
    );
  });
  test('renderReceipt reports every finding once when failing', () => {
    fc.assert(
      fc.property(fc.array(plain, { minLength: 1 }), (findings) =>
        expect(renderReceipt({ checked: 1, findings }).split('\n').length).toBe(
          findings.length + 1,
        ),
      ),
    );
  });
});
