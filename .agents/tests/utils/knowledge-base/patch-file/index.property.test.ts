import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { UsageError } from '../../../../utils/cli/usage-error.js';
import {
  applyBlockEdit,
  applyEdits,
  countLines,
  exactOccurrences,
  lineNumberAt,
  parsePatchFileRequest,
} from '../../../../utils/knowledge-base/patch-file/index.js';

const stubMatcher = { locateLine: () => -1, similarity: () => 0 };
const word = fc.stringMatching(/^[a-z]{3,8}$/u);
const content = fc.array(word, { maxLength: 12, minLength: 1 }).map((words) => words.join('\n'));

const pickUnique = fc.array(word, { maxLength: 8, minLength: 2 }).chain((words) =>
  fc.integer({ max: words.length - 1, min: 0 }).map((index) => ({
    target: `<<${index}>>`,
    text: words.map((entry, at) => (at === index ? `<<${index}>>` : entry)).join('\n'),
  })),
);

const thrownBy = (run: () => unknown): unknown => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};

describe('patch-file properties', () => {
  test('occurrences are within bounds and each one matches', async () => {
    await fc.assert(
      fc.property(content, word, (text, needle) => {
        const offsets = exactOccurrences(text, needle);
        expect(
          offsets.every(
            (offset) =>
              offset >= 0
              && offset + needle.length <= text.length
              && text.startsWith(needle, offset),
          ),
        ).toBe(true);
      }),
    );
  });

  test('line numbers are one-based and bounded by the line count', async () => {
    await fc.assert(
      fc.property(content, fc.nat(100), (text, offset) => {
        const line = lineNumberAt(text, Math.min(offset, text.length));
        expect(line >= 1 && line <= countLines(text)).toBe(true);
      }),
    );
  });

  test.each([
    { name: 'an edit whose new equals old is identity', replacement: (target: string) => target },
    { name: 'an edit and its reverse restore the content', replacement: () => 'REPLACED' },
  ])('$name', async ({ replacement }) => {
    await fc.assert(
      fc.property(pickUnique, ({ target, text }) => {
        const forward = applyBlockEdit(
          text,
          { new: replacement(target), old: target },
          stubMatcher,
        );
        const back = applyBlockEdit(
          forward.content,
          { new: target, old: replacement(target) },
          stubMatcher,
        );
        expect(back.content).toBe(text);
        expect(forward.receipt.occurrences).toBe(1);
      }),
    );
  });

  test('applyEdits returns one receipt per edit', async () => {
    await fc.assert(
      fc.property(pickUnique, ({ target, text }) => {
        const outcome = applyEdits(
          text,
          [
            { new: 'ONE', old: target },
            { new: target, old: 'ONE' },
          ],
          stubMatcher,
        );
        expect(outcome.receipts).toHaveLength(2);
        expect(outcome.content).toBe(text);
      }),
    );
  });

  test('parsing any string returns a request or throws a UsageError', async () => {
    await fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc.jsonValue().map((value) => JSON.stringify(value)),
        ),
        (raw) => {
          const thrown = thrownBy(() => parsePatchFileRequest(raw));
          expect(thrown === undefined || thrown instanceof UsageError).toBe(true);
        },
      ),
    );
  });

  test('a well-formed request round-trips through JSON', async () => {
    await fc.assert(
      fc.property(word, word, word, (file, old, replacement) => {
        const request = { edits: [{ new: replacement, old }], file: `/${file}` };
        expect(parsePatchFileRequest(JSON.stringify(request))).toEqual(request);
      }),
    );
  });

  test('a missing file field names the request JSON field', () => {
    expect(() => parsePatchFileRequest('{}')).toThrow(
      'The request JSON file field must be an absolute path.',
    );
  });
});
