export interface SanitizeFinding {
  readonly codePoint: string;
  readonly column: number;
  readonly line: number;
}

/**
 * Pure hidden-character logic for the agents-root sanitizer.
 *
 * One owner serves two consumers: `scripts/sanitize-hidden.ts`, which rewrites bytes on disk when
 * `--write` is passed, and `scripts/objective-reader/preflight.ts`, which reports findings and
 * writes nothing. Sharing this module is what keeps the record-time check and the byte transform in
 * agreement: a finding exists exactly where the transform would change a byte.
 */

/** Every character the transform rewrites, with its replacement. Strips map to the empty string. */
const REPLACEMENTS: Readonly<Record<string, string>> = {
  '\u00A0': ' ', // NON-BREAKING SPACE -> space
  '\u00AD': '', // SOFT HYPHEN -> removed
  '\u00D7': 'x', // MULTIPLICATION SIGN -> "x"
  '\u200B': '', // ZERO WIDTH SPACE -> removed
  '\u200C': '', // ZERO WIDTH NON-JOINER -> removed
  '\u200D': '', // ZERO WIDTH JOINER -> removed
  '\u201C': '"',
  '\u201D': '"',
  '\u201E': '"',
  '\u201F': '"',
  '\u301D': '"',
  '\u301E': '"',
  '\u301F': '"',
  '\u2010': '-', // HYPHEN -> "-"
  '\u2011': '-', // NON-BREAKING HYPHEN -> "-"
  '\u2012': '-', // FIGURE DASH -> "-"
  '\u2013': '-', // EN DASH -> "-"
  '\u2014': '-', // EM DASH -> "-"
  '\u2028': '\n', // LINE SEPARATOR -> newline
  '\u2029': '\n', // PARAGRAPH SEPARATOR -> newline
  '\u2033': '"', // DOUBLE PRIME
  '\u2036': '"', // REVERSED DOUBLE PRIME
  '\u2060': '', // WORD JOINER -> removed
  '\uFEFF': '', // BOM / ZERO WIDTH NO-BREAK SPACE -> removed
  '\uFF02': '"', // FULLWIDTH QUOTATION MARK -> '"'
};

/**
 * Stale control bytes the transform strips, as inclusive code-point ranges: 0x01-0x08, 0x0B,
 * 0x0C, 0x0E-0x1F, and 0x7F. The tab, newline, and carriage return a text file legitimately
 * carries are outside every range.
 */
const CONTROL_RANGES: readonly (readonly [number, number])[] = [
  [0x01, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x7f, 0x7f],
];

const CONTROL_CODE_POINTS: readonly number[] = CONTROL_RANGES.flatMap(([from, to]) =>
  Array.from({ length: to - from + 1 }, (_unused, index) => from + index),
);

const escapeForClass = (codePoint: number): string =>
  `\\u${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;

/** Every character the sanitizer rewrites or strips: the replacement keys plus the control bytes. */
const HIDDEN_CHARACTERS: readonly string[] = [
  ...Object.keys(REPLACEMENTS),
  ...CONTROL_CODE_POINTS.map((codePoint) => String.fromCodePoint(codePoint)),
];

// One character-class source feeds every match, so the finding scan, the rewrite, and the file
// discovery can never disagree about which characters are hidden.
const HIDDEN_CHARACTER_CLASS = HIDDEN_CHARACTERS.map((character) =>
  escapeForClass(character.codePointAt(0) ?? 0),
).join('');

const HIDDEN_CHARACTER_RE = new RegExp(`[${HIDDEN_CHARACTER_CLASS}]`, 'gu');

const HIDDEN_CHARACTER_TEST_RE = new RegExp(`[${HIDDEN_CHARACTER_CLASS}]`, 'u');

// Sinhala conjuncts depend on ZWJ and ZWNJ, so a line carrying Sinhala script is left alone by
// both consumers.
const SINHALA_RE = /[\u0D80-\u0DFF]/;

const codePointOf = (character: string): string =>
  `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;

/**
 * The same inventory as ripgrep `\x{....}` escapes, so the `--files-with-matches` discovery finds
 * exactly the files the transform would rewrite.
 */
export const hiddenCharacterRipgrepClass = (): string =>
  HIDDEN_CHARACTERS.map(
    (character) =>
      `\\x{${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}}`,
  ).join('');

/**
 * Every hidden character in `input`, in reading order, with the one-based line and code-point
 * column a reader would edit. A Sinhala line contributes nothing, matching the transform.
 */
export const sanitizeFindings = (input: string): readonly SanitizeFinding[] => {
  const findings: SanitizeFinding[] = [];
  input.split('\n').forEach((line, lineIndex) => {
    if (SINHALA_RE.test(line)) {
      return;
    }
    for (const [index, character] of [...line].entries()) {
      if (HIDDEN_CHARACTER_TEST_RE.test(character)) {
        findings.push({
          codePoint: codePointOf(character),
          column: index + 1,
          line: lineIndex + 1,
        });
      }
    }
  });
  return findings;
};

const sanitizeLine = (line: string): string =>
  SINHALA_RE.test(line)
    ? line
    : line.replace(HIDDEN_CHARACTER_RE, (found) => REPLACEMENTS[found] ?? '');

/** Rewrite every hidden character in `input`; a Sinhala line is returned byte-for-byte. */
export const sanitizeText = (input: string): string =>
  input.split('\n').map(sanitizeLine).join('\n');
