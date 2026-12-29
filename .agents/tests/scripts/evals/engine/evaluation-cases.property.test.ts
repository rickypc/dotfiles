import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  parseEvaluationCasesJsonl,
  validateEvaluationRubric,
} from '../../../../scripts/evals/engine/evaluation-cases.js';

const errorOf = (run: () => unknown): unknown => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};

describe('evaluation-cases properties', () => {
  test.each([
    { input: fc.string(), name: 'parseEvaluationCasesJsonl', run: parseEvaluationCasesJsonl },
    { input: fc.anything(), name: 'validateEvaluationRubric', run: validateEvaluationRubric },
  ])('$name throws only an Error on any input', async ({ input, run }) => {
    await fc.assert(
      fc.property(input, (value) => {
        const error = errorOf(() => run(value as never));
        expect(error === undefined || error instanceof Error).toBe(true);
      }),
    );
  });
  test('blank content is refused', async () => {
    await fc.assert(
      fc.property(fc.stringMatching(/^[ \n\t]{0,10}$/u), (blank) =>
        expect(() => parseEvaluationCasesJsonl(blank)).toThrow(),
      ),
    );
  });
});
