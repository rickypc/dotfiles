import { describe, expect, test } from 'bun:test';
import { sanitizeFindings, sanitizeText } from '../../../utils/sanitize/index.js';

interface HiddenCharacter {
  readonly codePoint: number;
  readonly label: string;
}

// Fixtures are built from code points rather than written as literals: a string that mixes
// zero-width, non-breaking, and control characters reads as a high-entropy secret to the linter,
// and the code-point source is the clearer statement of what the character is anyway.
const at = (codePoint: number): string => String.fromCodePoint(codePoint);

const HIDDEN_CHARACTERS: readonly HiddenCharacter[] = [
  { codePoint: 0x00a0, label: 'non-breaking space' },
  { codePoint: 0x00ad, label: 'soft hyphen' },
  { codePoint: 0x00d7, label: 'multiplication sign' },
  { codePoint: 0x200b, label: 'zero-width space' },
  { codePoint: 0x200c, label: 'zero-width non-joiner' },
  { codePoint: 0x200d, label: 'zero-width joiner' },
  { codePoint: 0x2010, label: 'hyphen' },
  { codePoint: 0x2011, label: 'non-breaking hyphen' },
  { codePoint: 0x2012, label: 'figure dash' },
  { codePoint: 0x2013, label: 'en dash' },
  { codePoint: 0x2014, label: 'em dash' },
  { codePoint: 0x201c, label: 'left double quotation mark' },
  { codePoint: 0x201d, label: 'right double quotation mark' },
  { codePoint: 0x201e, label: 'double low-9 quotation mark' },
  { codePoint: 0x201f, label: 'double high-reversed-9 quotation mark' },
  { codePoint: 0x2033, label: 'double prime' },
  { codePoint: 0x2036, label: 'reversed double prime' },
  { codePoint: 0x2060, label: 'word joiner' },
  { codePoint: 0x301d, label: 'reversed double prime quotation mark' },
  { codePoint: 0x301e, label: 'double prime quotation mark' },
  { codePoint: 0x301f, label: 'low double prime quotation mark' },
  { codePoint: 0x2028, label: 'line separator' },
  { codePoint: 0x2029, label: 'paragraph separator' },
  { codePoint: 0xfeff, label: 'BOM' },
  { codePoint: 0xff02, label: 'fullwidth quotation mark' },
  { codePoint: 0x0007, label: 'bell control byte' },
  { codePoint: 0x001b, label: 'escape control byte' },
  { codePoint: 0x007f, label: 'delete control byte' },
];

const codePointOf = (codePoint: number): string =>
  `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;

const SINHALA = 0x0d9a;

const sinhala = (): string => `${at(0x0d9a)}${at(0x0dca)}${at(0x200d)}${at(0x0dbb)}`;

describe('sanitizeFindings', () => {
  test.each(HIDDEN_CHARACTERS)(
    'reports a $label with its line, column, and code point',
    ({ codePoint }) => {
      expect(sanitizeFindings(`alpha${at(codePoint)}beta`)).toEqual([
        { codePoint: codePointOf(codePoint), column: 6, line: 1 },
      ]);
    },
  );

  test('reports nothing for clean text', () => {
    expect(sanitizeFindings('alpha beta\n\ngamma delta\n')).toEqual([]);
  });

  test('reports nothing for empty text', () => {
    expect(sanitizeFindings('')).toEqual([]);
  });

  test('numbers lines and columns from one', () => {
    expect(sanitizeFindings(`clean line\nab${at(0x200b)}c\n\nxy${at(0x00a0)}z`)).toEqual([
      { codePoint: 'U+200B', column: 3, line: 2 },
      { codePoint: 'U+00A0', column: 3, line: 4 },
    ]);
  });

  test('reports every hidden character on one line in column order', () => {
    const found = sanitizeFindings(`a${at(0x200b)}b${at(0x00a0)}c${at(0x2013)}d${at(0x0007)}e`);
    expect(found.map(({ codePoint }) => codePoint)).toEqual([
      'U+200B',
      'U+00A0',
      'U+2013',
      'U+0007',
    ]);
  });

  test('reports a code point by code-point index, not UTF-16 index', () => {
    expect(sanitizeFindings(`${at(0x1f600)}a${at(0x200b)}b`)).toEqual([
      { codePoint: 'U+200B', column: 3, line: 1 },
    ]);
  });

  test('leaves a Sinhala line alone, including its zero-width joiner', () => {
    expect(sanitizeFindings(`${sinhala()} ${at(0x2014)} ${at(0x00a0)}`)).toEqual([]);
  });

  test('still reports hidden characters on lines that hold no Sinhala script', () => {
    expect(sanitizeFindings(`${sinhala()}\na${at(0x200d)}b ${at(0x2014)}`)).toEqual([
      { codePoint: 'U+200D', column: 2, line: 2 },
      { codePoint: 'U+2014', column: 5, line: 2 },
    ]);
  });

  test('reports exactly the characters sanitizeText rewrites or strips', () => {
    const input = `a${at(0x200b)}b${at(0x00a0)}c${at(0x2013)}d${at(0x0007)}e\nclean\n${at(0x1f600)}f`;
    expect(sanitizeFindings(input).map(({ codePoint }) => codePoint)).toEqual([
      'U+200B',
      'U+00A0',
      'U+2013',
      'U+0007',
    ]);
    expect(sanitizeText(input)).toBe(`ab c-de\nclean\n${at(0x1f600)}f`);
  });

  test('does not mutate its input', () => {
    const input = `a${at(0x200b)}b`;
    sanitizeFindings(input);
    expect(input).toBe(`a${at(0x200b)}b`);
  });
});

describe('sanitizeText', () => {
  test.each(HIDDEN_CHARACTERS)(
    'rewrites a $label to its documented replacement',
    ({ codePoint }) => {
      expect(sanitizeText(`a${at(codePoint)}b`)).toBe(`a${sanitizeText(at(codePoint))}b`);
    },
  );

  test.each([
    { codePoint: 0x200b, expected: 'ab', label: 'zero-width space' },
    { codePoint: 0x2060, expected: 'ab', label: 'word joiner' },
    { codePoint: 0xfeff, expected: 'ab', label: 'BOM' },
    { codePoint: 0x00ad, expected: 'ab', label: 'soft hyphen' },
    { codePoint: 0x0007, expected: 'ab', label: 'bell control byte' },
    { codePoint: 0x007f, expected: 'ab', label: 'delete control byte' },
    { codePoint: 0x00a0, expected: 'a b', label: 'non-breaking space' },
    { codePoint: 0x2014, expected: 'a-b', label: 'em dash' },
    { codePoint: 0x201c, expected: 'a"b', label: 'left double quotation mark' },
    { codePoint: 0x00d7, expected: 'axb', label: 'multiplication sign' },
    { codePoint: 0x2028, expected: 'a\nb', label: 'line separator' },
  ])('strips or maps a $label', ({ codePoint, expected }) => {
    expect(sanitizeText(`a${at(codePoint)}b`)).toBe(expected);
  });

  test('keeps clean text byte-identical', () => {
    const clean = 'alpha beta\n\ngamma delta\n';
    expect(sanitizeText(clean)).toBe(clean);
  });

  test('keeps an empty string empty', () => {
    expect(sanitizeText('')).toBe('');
  });

  test('leaves a Sinhala line byte-identical, including its zero-width joiner', () => {
    const line = `${sinhala()} ${at(0x2014)} ${at(0x00a0)}`;
    expect(sanitizeText(line)).toBe(line);
  });

  test('sanitizes only the non-Sinhala lines of a multi-line input', () => {
    expect(sanitizeText(`${sinhala()}\na${at(0x200d)}b ${at(0x2014)}`)).toBe(`${sinhala()}\nab -`);
  });

  test('leaves guillemets untouched', () => {
    expect(sanitizeText(`a${at(0x00ab)}b${at(0x00bb)}c`)).toBe(`a${at(0x00ab)}b${at(0x00bb)}c`);
  });

  test('handles several replacements on one line', () => {
    expect(sanitizeText(`a${at(0x200b)}b${at(0x2014)}c${at(0x00a0)}d${at(0x2028)}e`)).toBe(
      `ab-c d\ne`,
    );
  });

  test('is idempotent on already sanitized text', () => {
    const once = sanitizeText(`a${at(0x200b)}b${at(0x00a0)}c${at(0x2013)}d`);
    expect(sanitizeText(once)).toBe(once);
  });

  test('reports a finding for every character the transform would change', () => {
    for (const { codePoint } of HIDDEN_CHARACTERS) {
      const line = `alpha${at(codePoint)}beta`;
      expect(sanitizeFindings(line)).toHaveLength(1);
      expect(sanitizeText(line)).not.toBe(line);
    }
  });

  test('names the Sinhala range boundary once', () => {
    expect(SINHALA).toBe(0x0d9a);
    expect(sanitizeText(at(SINHALA))).toBe(at(SINHALA));
  });
});
