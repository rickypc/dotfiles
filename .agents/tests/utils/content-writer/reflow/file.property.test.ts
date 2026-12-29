import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  classifyFile,
  DEFAULT_OPTIONS,
  reflowText,
  resolveBlocks,
  verifyInvariants,
} from '../../../../utils/content-writer/reflow/file.js';

const word = fc.stringMatching(/^[a-z]{1,12}$/u);
const paragraph = fc.array(word, { maxLength: 60, minLength: 1 }).map((words) => words.join(' '));
const prose = fc
  .array(paragraph, { maxLength: 4, minLength: 1 })
  .map((paragraphs) => `${paragraphs.join('\n\n')}\n`);
const modes = [
  { name: 'default mode', partial: {} },
  { name: 'band mode', partial: { band: true } },
];

describe('reflow file properties', () => {
  test.each(modes)('$name: reflowing twice equals reflowing once', async ({ partial }) => {
    await fc.assert(
      fc.property(prose, (text) =>
        expect(reflowText(reflowText(text, partial).output, partial).output).toBe(
          reflowText(text, partial).output,
        ),
      ),
    );
  });

  test.each(modes)(
    '$name: reflow keeps the word sequence and passes the invariants',
    async ({ partial }) => {
      await fc.assert(
        fc.property(prose, (text) => {
          const { output } = reflowText(text, partial);
          expect(output.split(/\s+/u).filter(Boolean)).toEqual(text.split(/\s+/u).filter(Boolean));
          expect(verifyInvariants(text, output)).toEqual([]);
        }),
      );
    },
  );

  test('band mode leaves no line over the width for plain words', async () => {
    await fc.assert(
      fc.property(prose, (text) =>
        expect(
          reflowText(text, { band: true })
            .output.split('\n')
            .every((entry) => entry.length <= 100),
        ).toBe(true),
      ),
    );
  });

  test('classification gives one record per line and blocks resolve without throwing', async () => {
    await fc.assert(
      fc.property(prose, (text) => {
        const records = classifyFile(text);
        expect(records.length).toBe(text.split('\n').length - 1 || records.length);
        expect(() => resolveBlocks(records, DEFAULT_OPTIONS)).not.toThrow();
      }),
    );
  });
});
