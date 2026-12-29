import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  baselinePathFor,
  compareSignals,
  parseSignals,
  renderCheck,
} from '../../../scripts/evals/check.js';

const errorOf = (run: () => unknown): unknown => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};

const rate = fc
  .nat({ max: 200 })
  .chain((total) =>
    fc
      .record({ passed: fc.nat({ max: total }), total: fc.constant(total + 1) })
      .map(({ passed, total: size }) => ({ passed: Math.min(passed, size), total: size })),
  );
const signals = fc.record({
  comprehension: rate,
  tokens: fc.integer({ max: 100_000, min: 1 }),
  trigger: rate,
});
const word = fc.stringMatching(/^[a-z]{1,8}$/u);
describe('check properties', () => {
  test('compareSignals of a measurement with itself reports no drop or growth', async () => {
    await fc.assert(
      fc.property(signals, (value) =>
        expect(compareSignals(value, value).every((line) => line.includes('floor'))).toBe(true),
      ),
    );
  });
  test('parseSignals round-trips valid signals', async () => {
    await fc.assert(
      fc.property(signals, (value) =>
        expect(parseSignals(JSON.stringify(value), 'x')).toEqual(value),
      ),
    );
  });
  test('parseSignals throws only an Error on any string', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) => {
        const error = errorOf(() => parseSignals(text, 'x'));
        expect(error === undefined || error instanceof Error).toBe(true);
      }),
    );
  });
  test('baselinePathFor is deterministic and under the agents root', async () => {
    await fc.assert(
      fc.property(word, word, (root, skill) => {
        expect(baselinePathFor(`/${root}`, skill)).toBe(
          `/${root}/corpus/skills/${skill}/baseline.json`,
        );
      }),
    );
  });
  test('renderCheck names the skill for either verdict', async () => {
    await fc.assert(
      fc.property(word, fc.boolean(), (skill, ok) =>
        expect(
          renderCheck({ baselinePath: 'b', currentPath: 'c', ok, regressions: ['r'], skill }),
        ).toContain(`check ${skill}:`),
      ),
    );
  });
});
