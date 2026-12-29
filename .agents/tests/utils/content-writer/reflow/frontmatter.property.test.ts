import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  fmEntries,
  normalizeFrontmatter,
  splitFrontmatter,
} from '../../../../utils/content-writer/reflow/frontmatter.js';
import { BAND_FLOOR, WIDTH } from '../../../../utils/content-writer/reflow/index.js';

const options = { band: true, bandFloor: BAND_FLOOR, width: WIDTH };
const line = fc.stringMatching(/^[A-Za-z0-9 :'"-]{0,40}$/u);
const document = fc
  .tuple(fc.array(line, { maxLength: 6 }), fc.array(line, { maxLength: 4 }))
  .map(([front, body]) => ['---', ...front, '---', ...body]);

describe('frontmatter properties', () => {
  test('splitting then rejoining reproduces the input', async () => {
    await fc.assert(
      fc.property(document, (lines) => {
        const text = lines.join('\n');
        const split = splitFrontmatter(text);
        expect(split === null ? text : ['---', ...split.fm, split.rest].join('\n')).toBe(text);
      }),
    );
  });

  test('text without a leading delimiter has no frontmatter', async () => {
    await fc.assert(
      fc.property(
        line.filter((value) => value.trim() !== '---'),
        (first) => expect(splitFrontmatter(first)).toBeNull(),
      ),
    );
  });

  test.each([
    {
      check: (lines: string[]) =>
        expect(normalizeFrontmatter(normalizeFrontmatter(lines, options).lines, options)).toEqual(
          normalizeFrontmatter(lines, options),
        ),
      name: 'normalizing twice equals normalizing once',
    },
    {
      check: (lines: string[]) =>
        expect(normalizeFrontmatter(lines, options)).toEqual(normalizeFrontmatter(lines, options)),
      name: 'the result is deterministic',
    },
  ])('$name', async ({ check }) => {
    await fc.assert(fc.property(document, (lines) => check(lines)));
  });

  test('every entry of a frontmatter block is non-empty', async () => {
    await fc.assert(
      fc.property(fc.array(line, { maxLength: 6 }), (front) =>
        expect(fmEntries(front).every((entry) => entry.length > 0)).toBe(true),
      ),
    );
  });
});
