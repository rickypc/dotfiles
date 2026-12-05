import { describe, expect, test } from 'bun:test';
import {
  type PreflightDeps,
  type PreflightSpec,
  preflight,
  SKILL_LINE_LIMIT,
} from '../../../scripts/objective-reader/preflight.js';

const CLEAN = 'Rule one holds.\n\nRule two holds.\n';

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

const specOf = (overrides: Partial<PreflightSpec> = {}): PreflightSpec => ({
  document: 'skills/demo/references/doc.md',
  ...overrides,
});

describe('preflight line limit', () => {
  const lines = (count: number): string => `${'x\n'.repeat(count)}`;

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
