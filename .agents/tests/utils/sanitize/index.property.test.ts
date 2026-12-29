import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  hiddenCharacterRipgrepClass,
  sanitizeFindings,
  sanitizeText,
} from '../../../utils/sanitize/index.js';

const hidden = fc.constantFrom(
  '\u00A0',
  '\u00AD',
  '\u200B',
  '\u2014',
  '\u201C',
  '\uFEFF',
  '\u0001',
  '\u007F',
  '\u2028',
);
const input = fc.array(fc.oneof(fc.string(), hidden)).map((parts) => parts.join(''));

describe('sanitize properties', () => {
  test.each([
    {
      check: (value: string) => expect(sanitizeText(sanitizeText(value))).toBe(sanitizeText(value)),
      name: 'sanitizing twice equals sanitizing once',
    },
    {
      check: (value: string) => expect(sanitizeFindings(sanitizeText(value))).toEqual([]),
      name: 'sanitized output has no findings',
    },
    {
      check: (value: string) =>
        expect(sanitizeFindings(value).every((found) => found.line >= 1 && found.column >= 1)).toBe(
          true,
        ),
      name: 'findings carry positive one-based positions',
    },
  ])('$name', async ({ check }) => {
    await fc.assert(fc.property(input, (value) => check(value)));
  });

  test('the ripgrep class is stable', () => {
    expect(hiddenCharacterRipgrepClass()).toBe(hiddenCharacterRipgrepClass());
  });
});
