import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { catalogDocument, parseQueries, triggerConfig } from '../../../scripts/evals/trigger.js';

const errorOf = (run: () => unknown): unknown => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const entries = fc.array(fc.record({ description: word, name: word }));
const queries = fc.array(
  fc.record({ id: word, query: fc.string(), should_trigger: fc.boolean() }),
  { maxLength: 6 },
);
const request = {
  answersDirectory: '/a',
  catalog: [],
  instructions: 'i',
  runtime: {
    hostPath: 'h',
    instances: 1,
    kvPerToken: 1,
    providerPath: 'p',
    runtimeEntry: 'r',
    weightsBytes: 1,
  },
  skill: 'demo',
};
describe('trigger properties', () => {
  test('parseQueries returns serialized live queries and drops retired ones', async () => {
    await fc.assert(
      fc.property(queries, (live) => {
        const retired = { id: 'old', query: 'q', retired: true, should_trigger: false };
        expect(parseQueries(JSON.stringify({ queries: [...live, retired] }))).toEqual(live);
      }),
    );
  });
  test('catalogDocument lists every entry once', async () => {
    await fc.assert(
      fc.property(entries, (catalog) =>
        expect(
          catalogDocument(catalog)
            .split('\n')
            .filter((line) => line.startsWith('- ')).length,
        ).toBe(catalog.length),
      ),
    );
  });
  test('triggerConfig builds one test per query in order', async () => {
    await fc.assert(
      fc.property(queries, (live) =>
        expect(triggerConfig(request, live).tests.map((test) => test.description)).toEqual(
          live.map(({ id }) => id),
        ),
      ),
    );
  });
  test('parseQueries throws only an Error on any string', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) => {
        const error = errorOf(() => parseQueries(text));
        expect(error === undefined || error instanceof Error).toBe(true);
      }),
    );
  });
});
