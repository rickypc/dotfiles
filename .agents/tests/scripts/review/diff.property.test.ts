import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { diffOps, escapeText, tokenize } from '../../../scripts/review/diff.js';

const text = fc.string({ maxLength: 40 });
const joined = (ops: readonly { kind: string; text: string }[], skip: string): string =>
  ops
    .filter((op) => op.kind !== skip)
    .map((op) => op.text)
    .join('');
describe('diff properties', () => {
  test('tokens joined equal the input', async () => {
    await fc.assert(
      fc.property(fc.string(), (value) => expect(tokenize(value).join('')).toBe(value)),
    );
  });
  test('keep and ins ops rebuild the new text, keep and del the old', async () => {
    await fc.assert(
      fc.property(text, text, (left, right) => {
        const { leftOps, rightOps } = diffOps(left, right);
        expect(joined(leftOps, 'ins')).toBe(left);
        expect(joined(rightOps, 'del')).toBe(right);
      }),
    );
  });
  test('diff of a text with itself has only keep ops', async () => {
    await fc.assert(
      fc.property(text, (value) => {
        const { leftOps, rightOps } = diffOps(value, value);
        expect([...leftOps, ...rightOps].every((op) => op.kind === 'keep')).toBe(true);
      }),
    );
  });
  test('escapeText leaves no raw angle bracket', async () => {
    await fc.assert(
      fc.property(fc.string(), (value) => expect(escapeText(value)).not.toMatch(/[<>]/u)),
    );
  });
});
