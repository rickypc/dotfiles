import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  highlightOf,
  MAX_CONCEPTS,
  narrowConcepts,
  renderNarrow,
} from '../../../scripts/knowledge-base/narrow.js';
import type { FileSystem } from '../../../utils/filesystem.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const fileSystem = { readFile: async () => 'line one\nline two' } as unknown as FileSystem;
const match = fc.record({
  description: word,
  path: word.map((value) => `shared/${value}.md`),
  title: word,
  type: word,
});
describe('narrow properties', () => {
  test('highlightOf is a substring of the content or empty and bounded', async () => {
    await fc.assert(
      fc.property(fc.string(), fc.string(), (content, query) => {
        const highlight = highlightOf(content, query);
        expect(highlight === '' || content.includes(highlight.trimEnd())).toBe(true);
        expect(highlight.length).toBeLessThanOrEqual(160);
      }),
    );
  });
  test('narrowConcepts returns at most the concept ceiling and counts the rest', async () => {
    await fc.assert(
      fc.property(fc.array(match, { maxLength: 8 }), word, async (matches, query) => {
        const { receipt, shown } = await narrowConcepts(fileSystem, {
          kbRoot: '/kb',
          matches: matches as never,
          query,
          scopes: ['shared'],
        });
        expect(shown.length).toBeLessThanOrEqual(MAX_CONCEPTS);
        expect(receipt.total).toBe(matches.length);
        expect(receipt.more).toBe(matches.length - shown.length);
      }),
    );
  });
  test('renderNarrow is deterministic', async () => {
    await fc.assert(
      fc.property(
        word,
        fc.array(word, { minLength: 1 }),
        fc.nat({ max: 5 }),
        (query, scopes, more) => {
          const receipt = { concepts: [], more, query, scopes, total: more };
          expect(renderNarrow(receipt)).toBe(renderNarrow(receipt));
        },
      ),
    );
  });
});
