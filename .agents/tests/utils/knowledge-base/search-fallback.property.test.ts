import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  commandText,
  fallbackQueryTokens,
  identifierTokens,
  rankedFileCap,
  rankFallbackFiles,
  rgFilesCommand,
  rgLiteralCommand,
  rgRankedCommand,
  skippedRgAttempts,
} from '../../../utils/knowledge-base/search-fallback.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const hit = fc.record({
  line: fc.integer({ max: 999, min: 1 }),
  path: fc.stringMatching(/^\/[a-z]{1,4}\/[a-z]{1,4}\.ts$/u),
  text: word,
});
const tokenHits = fc.array(fc.record({ hits: fc.array(hit, { maxLength: 6 }), token: word }), {
  maxLength: 4,
});

describe('search-fallback properties', () => {
  test.each([
    {
      check: (query: string) => {
        const tokens = fallbackQueryTokens(query);
        return new Set(tokens).size === tokens.length && tokens.every((token) => token !== '');
      },
      name: 'query tokens are unique and non-empty',
    },
    {
      check: (query: string) => {
        const tokens = identifierTokens(query);
        return new Set(tokens).size === tokens.length && tokens.every((token) => token.length >= 3);
      },
      name: 'identifier tokens are unique and at least three characters',
    },
  ])('$name for any query', async ({ check }) => {
    await fc.assert(fc.property(fc.string(), (query) => expect(check(query)).toBe(true)));
  });

  test.each([
    {
      check: (files: ReturnType<typeof rankFallbackFiles>) =>
        files.every(
          (file, index) =>
            index === 0
            || (files[index - 1]?.score ?? 0) > file.score
            || ((files[index - 1]?.score ?? 0) === file.score
              && (files[index - 1]?.path ?? '') <= file.path),
        ),
      name: 'is sorted by score then path',
    },
    {
      check: (files: ReturnType<typeof rankFallbackFiles>) =>
        files.length <= rankedFileCap
        && new Set(files.map((file) => file.path)).size === files.length,
      name: 'stays under the cap with unique paths',
    },
  ])('rankFallbackFiles $name', async ({ check }) => {
    await fc.assert(
      fc.property(tokenHits, (input) => expect(check(rankFallbackFiles(input))).toBe(true)),
    );
  });

  test('command builders are deterministic and render as text', async () => {
    await fc.assert(
      fc.property(word, word, fc.boolean(), (root, query, ignoreCase) => {
        expect(commandText(rgLiteralCommand(`/${root}`, query, ignoreCase))).toBe(
          commandText(rgLiteralCommand(`/${root}`, query, ignoreCase)),
        );
        expect(commandText(rgFilesCommand(`/${root}`))).toContain(`/${root}`);
        expect(commandText(rgRankedCommand(`/${root}`, query))).toContain(query);
      }),
    );
  });

  test('skipped attempts carry the detail for every strategy', async () => {
    await fc.assert(
      fc.property(word, word, word, (root, query, detail) =>
        expect(
          skippedRgAttempts(`/${root}`, query, detail).every(
            (entry) => entry.detail === detail && entry.status === 'skipped',
          ),
        ).toBe(true),
      ),
    );
  });
});
