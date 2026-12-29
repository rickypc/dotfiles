import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  activeQueriesOf,
  parseTriggerQuerySet,
  querySetBalanceProblems,
  type TriggerQuery,
  type TriggerQuerySet,
} from '../../../../../scripts/evals/engine/train/index.js';

const errorOf = (run: () => unknown): unknown => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const query = fc.record({
  id: word,
  query: word,
  retired: fc.option(word, { nil: undefined }),
  shouldTrigger: fc.boolean(),
  split: fc.constantFrom('train' as const, 'validation' as const),
});
const setOf = (queries: readonly TriggerQuery[]): TriggerQuerySet => ({
  kind: 'routing',
  queries,
  runsPerQuery: 3,
  skillName: 'demo',
  sourcePath: 'p',
  splits: {},
});
describe('train index properties', () => {
  test('activeQueriesOf is an ordered subset without retired queries', async () => {
    await fc.assert(
      fc.property(fc.array(query), (queries) => {
        const active = activeQueriesOf(setOf(queries as TriggerQuery[]));
        expect(active).toEqual(queries.filter((entry) => entry.retired === undefined));
      }),
    );
  });
  test('a repeated query text is always reported', async () => {
    await fc.assert(
      fc.property(word, (text) => {
        const twin = (id: string) => ({
          id,
          query: text,
          shouldTrigger: true,
          split: 'train' as const,
        });
        const problems = querySetBalanceProblems(setOf([twin('one'), twin('two')]));
        expect(problems.some((line) => line.includes('duplicates'))).toBe(true);
      }),
    );
  });
  test('parseTriggerQuerySet throws only an Error on any string', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) => {
        const error = errorOf(() => parseTriggerQuerySet(text, 'p.json'));
        expect(error === undefined || error instanceof Error).toBe(true);
      }),
    );
  });
  test('parseTriggerQuerySet rejects a query set without queries', async () => {
    await fc.assert(
      fc.property(word, (skill) =>
        expect(() =>
          parseTriggerQuerySet(JSON.stringify({ queries: [], skill_name: skill }), 'p.json'),
        ).toThrow(),
      ),
    );
  });
});
