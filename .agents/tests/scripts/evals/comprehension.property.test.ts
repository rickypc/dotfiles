import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { comprehensionTests } from '../../../scripts/evals/comprehension.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const probeSet = fc.record({
  document: fc.string(),
  queries: fc.array(fc.record({ expected: word, id: word, query: fc.string(), split: word }), {
    maxLength: 4,
  }),
  setPath: word,
  sourcePath: word,
});
const request = { answersDirectory: '/a', instructions: 'i' };
describe('comprehensionTests properties', () => {
  test('makes one test per probe', async () => {
    await fc.assert(
      fc.property(word, fc.array(probeSet, { maxLength: 4 }), (skill, sets) =>
        expect(comprehensionTests(skill, sets, request).length).toBe(
          sets.reduce((sum, set) => sum + set.queries.length, 0),
        ),
      ),
    );
  });
  test('output is deterministic and ordered by set then probe', async () => {
    await fc.assert(
      fc.property(word, fc.array(probeSet, { maxLength: 4 }), (skill, sets) => {
        const tests = comprehensionTests(skill, sets, request);
        expect(comprehensionTests(skill, sets, request)).toEqual(tests);
        expect(tests.map((entry) => entry.description)).toEqual(
          sets.flatMap((set, index) =>
            set.queries.map((query) => `comprehension/${skill}/${index}/${query.id}`),
          ),
        );
      }),
    );
  });
});
