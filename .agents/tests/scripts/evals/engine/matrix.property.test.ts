import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  casesFor,
  evaluateMatrix,
  evidenceSearchText,
  type MatrixCase,
  matrixFingerprintFor,
  normalizedText,
  validateMatrix,
} from '../../../../scripts/evals/engine/matrix.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const matrixCase = fc.record({
  assertions: fc.array(
    fc.record({
      expected: word,
      kind: fc.constantFrom('required-text' as const, 'forbidden-text' as const),
    }),
    { maxLength: 3, minLength: 1 },
  ),
  failureMode: word,
  id: word,
  independentVerifier: fc.constantFrom('source-structure' as const, 'matrix-shape' as const),
  repairBoundary: word,
  scenario: word,
  visibility: fc.constantFrom('candidate' as const, 'challenge' as const),
});
const cases = fc.uniqueArray(matrixCase, {
  comparator: (a, b) => a.id === b.id,
  maxLength: 5,
  minLength: 1,
});
const evidence = (text: string) => ({ delegatedChecks: {}, ownedFiles: new Set<string>(), text });
describe('matrix properties', () => {
  test('normalizedText is idempotent and leaves no double spaces', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) => {
        expect(normalizedText(normalizedText(text))).toBe(normalizedText(text));
        expect(normalizedText(text)).not.toMatch(/\s\s/u);
      }),
    );
  });
  test('the fingerprint ignores case order and is stable', async () => {
    await fc.assert(
      fc.property(cases, (list) => {
        expect(matrixFingerprintFor([...list].reverse())).toBe(matrixFingerprintFor(list));
      }),
    );
  });
  test('the fingerprint ignores whitespace-only changes in the evidence text', async () => {
    await fc.assert(
      fc.property(word, word, (left, right) =>
        expect(evidenceSearchText(`${left}   ${right}`, '')).toBe(
          evidenceSearchText(`${left} ${right}`, ''),
        ),
      ),
    );
  });
  test('casesFor returns only the requested visibility', async () => {
    await fc.assert(
      fc.property(
        cases,
        fc.constantFrom('candidate' as const, 'challenge' as const),
        (list, visibility) =>
          expect(casesFor(list, visibility).every((entry) => entry.visibility === visibility)).toBe(
            true,
          ),
      ),
    );
  });
  test('evaluateMatrix is deterministic with one result per assertion', async () => {
    await fc.assert(
      fc.property(cases, fc.string(), (list, text) => {
        const results = evaluateMatrix(list as MatrixCase[], evidence(text));
        expect(evaluateMatrix(list as MatrixCase[], evidence(text))).toEqual(results);
        expect(results.length).toBe(list.reduce((sum, entry) => sum + entry.assertions.length, 0));
      }),
    );
  });
  test('validateMatrix accepts generated complete matrices', async () => {
    await fc.assert(
      fc.property(cases, (list) =>
        expect(() => validateMatrix(list as MatrixCase[])).not.toThrow(),
      ),
    );
  });
});
