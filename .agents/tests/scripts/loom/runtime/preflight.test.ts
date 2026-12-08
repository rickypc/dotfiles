import { describe, expect, mock, test } from 'bun:test';
import {
  type PreflightDeps,
  type PreflightSpec,
  preflight,
} from '../../../../scripts/loom/runtime/preflight.js';
import { SKILL_LINE_LIMIT } from '../../../../utils/quality-engine/budgets.js';

const CLEAN = 'Rule one holds.\n\nRule two holds.\n';

// Fixtures that carry hidden characters are built from code points: a literal mixing zero-width,
// non-breaking, and control characters reads as a high-entropy secret to the linter.
const at = (codePoint: number): string => String.fromCodePoint(codePoint);

const checksOf = (rejections: readonly { check: string }[]): string[] =>
  rejections.map(({ check }) => check);

const depsOf = (
  files: Record<string, string> = {},
  counter: ((text: string) => number) | string = () => 10,
): PreflightDeps => ({
  countTokens: async () => counter,
  readText: async (file) => files[file],
});

const setOf = (...queries: object[]): string => JSON.stringify({ queries });

const sinhala = (): string => `${at(0x0d9a)}${at(0x0dca)}${at(0x200d)}${at(0x0dbb)}`;

const specOf = (overrides: Partial<PreflightSpec> = {}): PreflightSpec => ({
  document: 'skills/demo/references/doc.md',
  ...overrides,
});

describe('preflight line limit', () => {
  // A filler line of exactly 100 columns is band-canonical: greedy max-fill cannot add a second
  // atom to it, so the reflow-width check stays silent and only the line limit is exercised.
  const lines = (count: number): string => `${'x'.repeat(100)}\n`.repeat(count);

  test('rejects a SKILL.md above the limit and names the count', async () => {
    const found = await preflight(
      specOf({ document: 'skills/demo/SKILL.md' }),
      lines(SKILL_LINE_LIMIT + 1),
      depsOf(),
    );
    expect(found).toEqual([
      {
        check: 'line-limit',
        reason: `skills/demo/SKILL.md has ${SKILL_LINE_LIMIT + 1} lines; the limit is ${SKILL_LINE_LIMIT}.`,
      },
    ]);
  });

  test('accepts a SKILL.md at the limit and any other document above it', async () => {
    expect(
      await preflight(
        specOf({ document: 'skills/demo/SKILL.md' }),
        lines(SKILL_LINE_LIMIT),
        depsOf(),
      ),
    ).toEqual([]);
    expect(
      checksOf(await preflight(specOf(), lines(SKILL_LINE_LIMIT + 50), depsOf())),
    ).not.toContain('line-limit');
  });
});

describe('preflight reflow width', () => {
  test('accepts a document already wrapped inside 100 columns', async () => {
    expect(await preflight(specOf(), CLEAN, depsOf())).toEqual([]);
  });

  test('rejects a paragraph that a reflow would change', async () => {
    const wide = `${'word '.repeat(40).trim()}\n`;
    const found = await preflight(specOf(), wide, depsOf());
    expect(found).toEqual([
      { check: 'reflow-width', reason: 'Blocks run past 100 columns; reflow the document first.' },
    ]);
  });
});

describe('preflight band reflow', () => {
  // Band mode refills every reflowable block with the greedy max-fill objective, so a block
  // whose authored lines fall short of the band is a rejection exactly like a block that runs
  // past the limit: both are blocks the band reflow would rewrite.
  const bandCanonical = [
    'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau',
    'upsilon.',
  ].join('\n');

  const underFilled = [
    'Alpha beta gamma delta epsilon zeta eta theta iota kappa.',
    'Lambda mu nu xi omicron pi rho sigma tau upsilon.',
  ].join('\n');

  test('accepts a band-canonical block byte-identically', async () => {
    expect(await preflight(specOf(), `${bandCanonical}\n`, depsOf())).toEqual([]);
    expect(await preflight(specOf(), CLEAN, depsOf())).toEqual([]);
  });

  test('rejects an under-filled block the band reflow would refill', async () => {
    const found = await preflight(specOf(), `${underFilled}\n`, depsOf());
    expect(found).toEqual([
      { check: 'reflow-width', reason: 'Blocks run past 100 columns; reflow the document first.' },
    ]);
  });

  test('rejects a block whose lines run past 100 columns', async () => {
    const wide = `${'word '.repeat(40).trim()}\n`;
    const found = await preflight(specOf(), wide, depsOf());
    expect(found).toEqual([
      { check: 'reflow-width', reason: 'Blocks run past 100 columns; reflow the document first.' },
    ]);
  });

  test('rejects an over-limit block outside the exempt classes and names its line', async () => {
    // A link atom is atomic and stays byte-identical, so the owner rule accepts it; a table row
    // is an exempt class. Neither may reach the record-time check as a non-exempt residual.
    const tableRow = `| ${'header | '.repeat(30)}\n`;
    const linkAtom = `[label](https://example.com/${'a'.repeat(110)})\n`;
    for (const text of [tableRow, linkAtom]) {
      expect(await preflight(specOf(), text, depsOf())).toEqual([]);
    }
    const found = await preflight(specOf(), `${'word '.repeat(40).trim()}\n`, depsOf());
    expect(found[0]?.check).toBe('reflow-width');
  });

  test('reads only the in-memory text and never reaches a write seam', async () => {
    const readText = mock(async (file: string) => files[file]);
    const writeText = mock(async () => undefined);
    const deps: PreflightDeps & { readonly writeText: typeof writeText } = {
      countTokens: async () => () => 10,
      readText,
      writeText,
    };
    const files: Record<string, string> = {};
    const found = await preflight(
      specOf({ document: 'skills/demo/SKILL.md' }),
      'Rule one holds.\n\nab\u200Bc\n',
      deps,
    );
    expect(checksOf(found)).toEqual(['sanitize']);
    expect(readText).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe('preflight sanitize findings', () => {
  const hiddenCharacters = [
    ['zero-width space', 'a\u200Bb', 'U+200B'],
    ['BOM', 'a\uFEFFb', 'U+FEFF'],
    ['non-breaking space', 'a\u00A0b', 'U+00A0'],
    ['en dash', 'a\u2013b', 'U+2013'],
  ] as const;

  test('accepts a document with no hidden characters', async () => {
    expect(await preflight(specOf(), CLEAN, depsOf())).toEqual([]);
    expect(await preflight(specOf(), `${'word '.repeat(40).trim()}\n`, depsOf())).toHaveLength(1);
  });

  test.each(hiddenCharacters)(
    'rejects a %s and names its line, column, and code point',
    async (_label, text, codePoint) => {
      const found = await preflight(specOf(), `${text}\n`, depsOf());
      expect(found).toHaveLength(1);
      expect(found[0]?.check).toBe('sanitize');
      expect(found[0]?.reason).toContain(`line 1 column 2 ${codePoint}`);
    },
  );

  test('rejects every hidden character in the document with its own position', async () => {
    const found = await preflight(
      specOf(),
      `clean line\n\nab${at(0x200b)}c\n\nxy${at(0x00a0)}z\n`,
      depsOf(),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.check).toBe('sanitize');
    expect(found[0]?.reason).toContain('line 3 column 3 U+200B');
    expect(found[0]?.reason).toContain('line 5 column 3 U+00A0');
  });

  test('leaves a Sinhala line alone, including its zero-width joiner', async () => {
    expect(await preflight(specOf(), `${sinhala()} ${at(0x2014)} abc\n`, depsOf())).toEqual([]);
  });
});

describe('preflight probe evidence', () => {
  const spec = specOf({ setPath: '/set.json' });

  test('skips the check when the spec names no set', async () => {
    expect(await preflight(specOf(), CLEAN, depsOf())).toEqual([]);
  });

  test.each([
    ['a missing set', {}, 'is missing'],
    ['an invalid set', { '/set.json': 'nope' }, 'is not valid JSON'],
  ])('reports %s', async (_name, files, reason) => {
    const found = await preflight(spec, CLEAN, depsOf(files));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ check: 'probe-evidence' });
    expect(found[0]?.reason).toContain(reason);
  });

  test('accepts evidence found exactly once and ignores retired probes', async () => {
    const set = setOf(
      { evidence: 'Rule one holds.' },
      { evidence: 'gone entirely', retired: 'old' },
      { id: 'no-evidence' },
    );
    expect(await preflight(spec, CLEAN, depsOf({ '/set.json': set }))).toEqual([]);
  });

  test('finds one-line evidence in a document wrapped across lines', async () => {
    const wrapped = 'Rule one\n  holds, and\nrule two holds.\n';
    const set = setOf({ evidence: 'Rule one holds, and rule two holds.' });
    expect(await preflight(spec, wrapped, depsOf({ '/set.json': set }))).toEqual([]);
  });

  test.each([
    ['absent', 'Rule three holds.'],
    ['repeated', 'Rule'],
  ])('rejects evidence that is %s', async (_name, evidence) => {
    const found = await preflight(spec, CLEAN, depsOf({ '/set.json': setOf({ evidence }) }));
    expect(found).toEqual([
      {
        check: 'probe-evidence',
        reason: `Probe evidence is not found exactly once: "${evidence}"`,
      },
    ]);
  });
});

describe('preflight token budget', () => {
  test('reports a tokenizer that cannot load', async () => {
    expect(await preflight(specOf(), CLEAN, depsOf({}, 'no tokenizer'))).toEqual([
      { check: 'token-budget', reason: 'no tokenizer' },
    ]);
  });

  test('reports an unreadable ratchet file', async () => {
    const found = await preflight(
      specOf({ ratchetPath: '/ratchet.json' }),
      CLEAN,
      depsOf({ '/ratchet.json': 'nope' }),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.check).toBe('token-budget');
  });

  test('rejects a document over the limit with no ratchet entry and accepts one within it', async () => {
    const over = await preflight(
      specOf(),
      CLEAN,
      depsOf({}, () => 6000),
    );
    expect(over).toHaveLength(1);
    expect(over[0]).toMatchObject({ check: 'token-budget' });
    expect(
      await preflight(
        specOf(),
        CLEAN,
        depsOf({}, () => 100),
      ),
    ).toEqual([]);
  });

  test('allows an over-limit document at its ratchet and rejects growth past it', async () => {
    const ratchet = JSON.stringify({ documents: { 'skills/demo/references/doc.md': 6000 } });
    const spec = specOf({ ratchetPath: '/ratchet.json' });
    const files = { '/ratchet.json': ratchet };
    expect(
      await preflight(
        spec,
        CLEAN,
        depsOf(files, () => 6000),
      ),
    ).toEqual([]);
    expect(
      await preflight(
        spec,
        CLEAN,
        depsOf(files, () => 6001),
      ),
    ).toHaveLength(1);
  });
});

test('reports every failing check together, cheap checks first', async () => {
  const wide = `${'word '.repeat(40).trim()}\n`;
  const found = await preflight(
    specOf({ document: 'skills/demo/SKILL.md', setPath: '/set.json' }),
    `${wide}${'x\n'.repeat(600)}`,
    depsOf({ '/set.json': setOf({ evidence: 'absent text' }) }, () => 9000),
  );
  expect(checksOf(found)).toEqual(['line-limit', 'reflow-width', 'probe-evidence', 'token-budget']);
});
