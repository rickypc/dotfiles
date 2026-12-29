import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { NO_ANSWER, parseAnswer } from '../../../../scripts/evals/reader/answer.js';

const allowed = new Set(['', NO_ANSWER, 'A', 'B', 'C', 'D', 'E', 'F']);
const query = 'Which?\nA. one\nB. two';
describe('parseAnswer properties', () => {
  test('never throws and returns an allowed label for any reply and query', async () => {
    await fc.assert(
      fc.property(fc.string(), fc.string(), (reply, text) =>
        expect(allowed.has(parseAnswer(reply, text))).toBe(true),
      ),
    );
  });
  test('a well formed reply selects the label it names', async () => {
    await fc.assert(
      fc.property(fc.constantFrom('A', 'B'), (label) =>
        expect(parseAnswer(`Answer: ${label}`, query)).toBe(label),
      ),
    );
  });
  test('a query without two options yields no answer', async () => {
    await fc.assert(
      fc.property(fc.string(), (reply) => expect(parseAnswer(reply, 'no options here')).toBe('')),
    );
  });
});
