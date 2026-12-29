import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { tokenizeBackendRow } from '../../../utils/knowledge-base/tokenizer.js';

describe('tokenizeBackendRow properties', () => {
  test.each([
    {
      check: (line: string) => tokenizeBackendRow(line).every((token) => token !== ''),
      name: 'never yields an empty token',
    },
    {
      check: (line: string) => {
        const first = JSON.stringify(tokenizeBackendRow(line));
        const second = JSON.stringify(tokenizeBackendRow(line));
        return first === second;
      },
      name: 'is deterministic',
    },
  ])('$name', async ({ check }) => {
    await fc.assert(fc.property(fc.string(), (line) => expect(check(line)).toBe(true)));
  });

  test('plain words tokenize to themselves and re-tokenizing is stable', async () => {
    await fc.assert(
      fc.property(fc.array(fc.stringMatching(/^[a-z0-9./:_-]{1,8}$/u)), (words) => {
        const tokens = tokenizeBackendRow(words.join(' '));
        expect(tokens).toEqual(words);
        expect(tokenizeBackendRow(tokens.join(' '))).toEqual(tokens);
      }),
    );
  });
});
