import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { scanText } from '../../../utils/content-writer/prose-cues.js';

const anyText = fc.oneof(
  fc.string(),
  fc.array(fc.string()).map((lines) => lines.join('\n')),
);

describe('scanText properties', () => {
  test.each([
    {
      check: (text: string) => expect(scanText(text)).toEqual(scanText(text)),
      name: 'is deterministic',
    },
    {
      check: (text: string) => {
        const report = scanText(text);
        expect(
          report.matches.every((match) => match.line >= 1 && match.line <= report.lineCount),
        ).toBe(true);
      },
      name: 'keeps match lines within the line count',
    },
    {
      check: (text: string) =>
        expect(scanText(text).flaggedLineCount).toBe(scanText(text).matches.length),
      name: 'counts one flagged line per match',
    },
  ])('$name on any string', async ({ check }) => {
    await fc.assert(fc.property(anyText, (text) => check(text)));
  });

  test('empty text yields no matches', () => {
    expect(scanText('').matches).toEqual([]);
  });
});
