import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { corpusPathFor, corpusRoot } from '../../../scripts/evals/corpus.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
describe('corpus properties', () => {
  test('corpusPathFor lies under corpusRoot and is deterministic', async () => {
    await fc.assert(
      fc.property(word, fc.array(word, { maxLength: 4 }), (root, segments) => {
        const path = corpusPathFor(`/${root}`, ...segments);
        expect(path.startsWith(corpusRoot(`/${root}`))).toBe(true);
        expect(corpusPathFor(`/${root}`, ...segments)).toBe(path);
      }),
    );
  });
});
