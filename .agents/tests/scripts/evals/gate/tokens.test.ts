import { describe, expect, mock, test } from 'bun:test';
import * as realPath from 'node:path';
import * as realAtoms from '../../../../scripts/evals/engine/atom/index.js';
import { DOCUMENT_TOKEN_LIMIT } from '../../../../scripts/evals/engine/budgets.js';
import * as realPaths from '../../../../scripts/evals/gate/paths.js';
import * as realPolicy from '../../../../scripts/evals/gate/policy.js';
import type { CommandResult, CommandSpec } from '../../../../utils/contracts.js';

// Real implementations are registered so no divergent double leaks into other same-process files.
mock.module('node:path', () => ({ ...realPath, default: realPath }));
mock.module('../../../../../scripts/loom/gate/paths.js', () => realPaths);
mock.module('../../../../../scripts/evals/gate/policy.js', () => realPolicy);
mock.module('../../../utils/quality-engine/atom/index.js', () => realAtoms);

const {
  RATCHET_FILE,
  TOKEN_CHECK,
  TOKENIZER_REPO,
  budgetProblems,
  growthProblems,
  guardOnlyProblems,
  loadTokenCounter,
  lostAtomProblems,
  mergeChecks,
  packageCheck,
  parseRatchet,
  tokenChecks,
} = await import('../../../../scripts/evals/gate/tokens.js');

const { renderAtomMap } = await import('../../../../scripts/evals/engine/atom/build.js');

const ROOT = '/r';
const atomMapFor = (document: string, text: string): string =>
  renderAtomMap({
    atoms: realAtoms.sourceUnits(text).map((unit) => {
      const textSha256 = realAtoms.sha256Hex(realAtoms.normalizeText(unit.text));
      return {
        behavioral: false,
        harmful: 0,
        helpful: 0,
        id: `r-${textSha256.slice(0, 10)}`,
        placements: [{ headingPath: [...unit.headingPath] }],
        precedence: 0,
        probeIds: ['train-01'],
        status: 'active' as const,
        tags: [],
        textSha256,
      };
    }),
    sensitivity: [],
    source: document,
  });

const words = (text: string): number => text.split(/\s+/u).filter(Boolean).length;

describe('loadTokenCounter', () => {
  const directory = `/cache/${TOKENIZER_REPO}/snapshots/rev1`;

  test('counts tokens with the pinned Gemma tokenizer files', async () => {
    const reads: string[] = [];
    const built: object[] = [];
    class FakeTokenizer {
      readonly encode: (text: string) => { ids: readonly number[] };

      constructor(tokenizer: object, config: object) {
        built.push(tokenizer, config);
        this.encode = (text) => ({
          ids: text.split(' ').filter(Boolean) as unknown as readonly number[],
        });
      }
    }
    const counter = await loadTokenCounter({
      cacheRoot: '/cache',
      importLibrary: mock(async () => ({ Tokenizer: FakeTokenizer })),
      readText: mock(async (file: string) => {
        reads.push(file);
        return file.endsWith('tokenizer.json') ? '{"a":1}' : '{"b":2}';
      }),
      revision: 'rev1',
    });

    expect(typeof counter).toBe('function');
    expect((counter as (text: string) => number)('one two three')).toBe(3);
    expect(reads.sort()).toEqual([
      `${directory}/tokenizer.json`,
      `${directory}/tokenizer_config.json`,
    ]);
    expect(built).toEqual([{ a: 1 }, { b: 2 }]);
  });

  test.each([
    ['tokenizer.json', 'tokenizer_config.json'],
    ['tokenizer_config.json', 'tokenizer.json'],
  ])(
    'a missing %p yields the download instruction and never loads the library',
    async (missing) => {
      const importLibrary = mock(async () => {
        throw new Error('must not load');
      });
      const result = await loadTokenCounter({
        cacheRoot: '/cache',
        importLibrary,
        readText: async (file: string) => (file.endsWith(`/${missing}`) ? undefined : '{}'),
        revision: 'rev1',
      });

      expect(result).toBe(
        `The Gemma tokenizer files are missing under ${directory}; run the objective reader once so it downloads the pinned revision.`,
      );
      expect(importLibrary).not.toHaveBeenCalled();
    },
  );
});

describe('parseRatchet', () => {
  test('a missing file is an empty ratchet and a valid file lists its documents', () => {
    expect(parseRatchet(undefined)).toEqual({ documents: {} });
    expect(parseRatchet('{}')).toEqual({ documents: {} });
    expect(parseRatchet('{"documents":{"a.md":7001}}')).toEqual({ documents: { 'a.md': 7001 } });
  });

  test.each([
    ['not json', 'is not valid JSON.'],
    ['{"documents":{"a.md":"7"}}', 'must map each document to a positive integer token count.'],
    ['{"documents":{"a.md":0}}', 'must map each document to a positive integer token count.'],
    ['{"documents":{"a.md":1.5}}', 'must map each document to a positive integer token count.'],
  ])('%p is rejected', (text, reason) => {
    expect(parseRatchet(text)).toBe(`${RATCHET_FILE} ${reason}`);
  });
});

describe('budgetProblems', () => {
  test('a document within the limit passes unless a stale ratchet entry remains', () => {
    expect(budgetProblems('a.md', DOCUMENT_TOKEN_LIMIT, {})).toEqual([]);
    expect(budgetProblems('a.md', 100, { 'b.md': 9000 })).toEqual([]);
    expect(budgetProblems('a.md', 4000, { 'a.md': 6000 })).toEqual([
      `a.md is 4000 Gemma tokens, within the ${DOCUMENT_TOKEN_LIMIT} limit; remove its ratchet entry (6000) from ${RATCHET_FILE}.`,
    ]);
  });

  test('an over-limit document needs a ratchet entry and may only shrink', () => {
    expect(budgetProblems('a.md', 5001, {})).toEqual([
      `a.md is 5001 Gemma tokens; the limit is ${DOCUMENT_TOKEN_LIMIT} and ${RATCHET_FILE} has no entry for it.`,
    ]);
    expect(budgetProblems('a.md', 6001, { 'a.md': 6000 })).toEqual([
      'a.md is 6001 Gemma tokens, above its ratchet of 6000; an over-limit document may only shrink.',
    ]);
    expect(budgetProblems('a.md', 6000, { 'a.md': 6000 })).toEqual([]);
    expect(budgetProblems('a.md', 5500, { 'a.md': 6000 })).toEqual([]);
  });
});

describe('tokenChecks', () => {
  const read = (files: Record<string, string>) => async (file: string) => files[file];

  test('without a counter the token gate is skipped', async () => {
    expect(await tokenChecks(['a.md'], { agentsRoot: ROOT, readText: read({}) })).toEqual([]);
  });

  test('a counter that cannot load fails one named check', async () => {
    expect(
      await tokenChecks(['a.md'], {
        agentsRoot: ROOT,
        readText: read({}),
        tokenCounter: async () => 'no tokenizer',
      }),
    ).toEqual([[TOKEN_CHECK, ['no tokenizer']]]);
  });

  test('an invalid ratchet fails one named check', async () => {
    expect(
      await tokenChecks(['a.md'], {
        agentsRoot: ROOT,
        readText: read({ [`${ROOT}/${RATCHET_FILE}`]: 'broken' }),
        tokenCounter: async () => words,
      }),
    ).toEqual([[TOKEN_CHECK, [`${RATCHET_FILE} is not valid JSON.`]]]);
  });

  test('only documents with a budget problem are returned and a missing document counts as empty', async () => {
    const big = Array.from({ length: DOCUMENT_TOKEN_LIMIT + 1 }, () => 'w').join(' ');
    const checks = await tokenChecks(['big.md', 'ok.md', 'gone.md'], {
      agentsRoot: ROOT,
      readText: read({ [`${ROOT}/big.md`]: big, [`${ROOT}/ok.md`]: 'small text' }),
      tokenCounter: async () => words,
    });

    expect(checks).toEqual([
      [
        'big.md',
        [
          `big.md is ${DOCUMENT_TOKEN_LIMIT + 1} Gemma tokens; the limit is ${DOCUMENT_TOKEN_LIMIT} and ${RATCHET_FILE} has no entry for it.`,
        ],
      ],
    ]);
  });
});

describe('mergeChecks', () => {
  test('extra problems join a check of the same name and unknown names are appended', () => {
    expect(
      mergeChecks(
        [
          ['a.md', ['receipt']],
          ['b.md', []],
        ],
        [
          ['a.md', ['budget']],
          ['c.md', ['solo']],
        ],
      ),
    ).toEqual([
      ['a.md', ['receipt', 'budget']],
      ['b.md', []],
      ['c.md', ['solo']],
    ]);
    expect(mergeChecks([['a.md', ['x']]], [])).toEqual([['a.md', ['x']]]);
  });
});

describe('growthProblems', () => {
  test('shrinking or equal totals pass and growth names the delta', () => {
    expect(growthProblems([{ after: 90, before: 100, document: 'a.md' }])).toEqual([]);
    expect(growthProblems([{ after: 100, before: 100, document: 'a.md' }])).toEqual([]);
    expect(growthProblems([{ after: 0, before: 100, document: 'a.md' }])).toEqual([]);
    expect(growthProblems([{ after: 101, before: 100, document: 'a.md' }])).toEqual([
      'The package grows by 1 Gemma tokens (100 before, 101 after); an edit must not add tokens.',
    ]);
  });

  test('a move that removes as many tokens as it adds nets to zero', () => {
    expect(
      growthProblems([
        { after: 40, before: 100, document: 'a.md' },
        { after: 160, before: 100, document: 'b.md' },
      ]),
    ).toEqual([]);
  });

  test('a new file without a HEAD version is flagged and counted as growth', () => {
    expect(growthProblems([{ after: 30, before: undefined, document: 'new.md' }])).toEqual([
      'new.md has no HEAD version; its 30 Gemma tokens count as growth.',
      'The package grows by 30 Gemma tokens (0 before, 30 after); an edit must not add tokens.',
    ]);
  });
});

describe('lostAtomProblems', () => {
  const beforeText = 'Alpha rule applies always here.\n\nBeta rule applies never there.\n';
  const alphaOnly = 'Alpha rule applies always here.\n';
  const betaSha = realAtoms.sha256Hex(realAtoms.normalizeText('Beta rule applies never there.'));
  const beforeMaps = new Map([['a.md', realAtoms.parseAtomMap(atomMapFor('a.md', beforeText))]]);
  const beforeTexts = new Map([['a.md', beforeText]]);
  const check = (after: Record<string, string>, linked: Record<string, string> = {}) =>
    lostAtomProblems({
      after: new Map(Object.entries(after)),
      beforeMaps,
      beforeTexts,
      linked: new Map(Object.entries(linked)),
    });

  test('atoms that stay in their document are not lost', () => {
    expect(check({ 'a.md': beforeText })).toEqual([]);
  });

  test('an atom deleted from the package is reported with its sentence', () => {
    expect(check({ 'a.md': alphaOnly })).toEqual([
      `a.md lost atom r-${betaSha.slice(0, 10)}: Beta rule applies never there.`,
    ]);
  });

  test('a retired atom is ignored and an unknown sentence falls back to the atom id', () => {
    const retired = realAtoms.parseAtomMap(atomMapFor('a.md', beforeText));
    const map = {
      ...retired,
      atoms: retired.atoms.map((atom) => ({ ...atom, status: 'retired' as const })),
    };
    expect(
      lostAtomProblems({
        after: new Map([['a.md', '']]),
        beforeMaps: new Map([['a.md', map]]),
        beforeTexts,
        linked: new Map(),
      }),
    ).toEqual([]);
    expect(
      lostAtomProblems({
        after: new Map([['a.md', alphaOnly]]),
        beforeMaps,
        beforeTexts: new Map(),
        linked: new Map(),
      }),
    ).toEqual([`a.md lost atom r-${betaSha.slice(0, 10)}: r-${betaSha.slice(0, 10)}`]);
  });

  test('a relocated atom needs a read-when trigger line in its source document', () => {
    const moved = 'Beta rule applies never there.\n';
    const trigger = `${alphaOnly}\nRead [more](references/b.md) when the beta case applies.\n`;
    expect(check({ 'a.md': trigger, 'references/b.md': moved })).toEqual([]);
    expect(check({ 'a.md': trigger }, { 'references/b.md': moved })).toEqual([]);
    expect(check({ 'a.md': alphaOnly, 'references/b.md': moved })).toEqual([
      `a.md relocated atom r-${betaSha.slice(0, 10)} to references/b.md without a read-when trigger line: Beta rule applies never there.`,
    ]);
    expect(
      check({
        'a.md': `${alphaOnly}\nSee references/b.md for the beta case.\n`,
        'references/b.md': moved,
      }),
    ).toHaveLength(1);
  });

  test('a trigger may name the destination by its full path', () => {
    const moved = 'Beta rule applies never there.\n';
    const trigger = `${alphaOnly}\nWhen the beta case applies, read skills/x/b.md.\n`;
    expect(check({ 'a.md': trigger, 'skills/x/b.md': moved })).toEqual([]);
  });

  test('a document missing from the after set counts every atom as lost', () => {
    expect(check({})).toHaveLength(2);
  });
});

const executorFor = (heads: Record<string, string>, changed = '') =>
  mock(async (spec: CommandSpec): Promise<CommandResult> => {
    if (spec.args[0] === 'diff') {
      return { code: 0, stderr: '', stdout: changed };
    }
    const head = heads[(spec.args[1] ?? '').replace('HEAD:./', '')];
    return head === undefined
      ? { code: 128, stderr: 'missing', stdout: '' }
      : { code: 0, stderr: '', stdout: head };
  });

const run = async (
  args: readonly string[],
  options: {
    readonly changed?: string;
    readonly counter?: Awaited<
      ReturnType<NonNullable<Parameters<typeof packageCheck>[1]['tokenCounter']>>
    > | null;
    readonly files?: Record<string, string>;
    readonly heads?: Record<string, string>;
    readonly known?: readonly string[];
  },
) => {
  const out: string[] = [];
  const executor = executorFor(options.heads ?? {}, options.changed);
  const counter = options.counter === undefined ? words : options.counter;
  const code = await packageCheck(args, {
    agentsRoot: ROOT,
    executor,
    listDocuments: async () => options.known ?? [],
    readText: async (file) => options.files?.[file],
    ...(counter === null ? {} : { tokenCounter: async () => counter }),
    write: (message) => out.push(message),
  });
  return { code, executor, out: out.join('') };
};

const before = 'Alpha rule applies always here.\n\nBeta rule applies never there.\n';

describe('packageCheck', () => {
  test('without a usable counter the command fails with the reason', async () => {
    expect(await run(['a.md'], { counter: null })).toMatchObject({
      code: 1,
      out: 'instruction-gate package-check: no token counter is configured\n',
    });
    expect(await run(['a.md'], { counter: 'no tokenizer' })).toMatchObject({
      code: 1,
      out: 'instruction-gate package-check: no tokenizer\n',
    });
  });

  test('a shrinking package that keeps every atom passes', async () => {
    const result = await run(['AGENTS.md'], {
      files: { [`${ROOT}/AGENTS.md`]: before },
      heads: {
        'AGENTS.md': `${before}\nExtra padding words that were removed.\n`,
        'corpus/atoms/AGENTS.md': atomMapFor('AGENTS.md', before),
      },
    });

    expect(result.code).toBe(0);
    expect(JSON.parse(result.out)).toEqual({
      documents: [{ after: words(before), before: words(before) + 6, document: 'AGENTS.md' }],
      problems: [],
    });
  });

  test('growth and a lost atom both fail the package', async () => {
    const after =
      'Alpha rule applies always here.\n\nA brand new long sentence appears here instead.\n';
    const result = await run(['AGENTS.md'], {
      files: { [`${ROOT}/AGENTS.md`]: after },
      heads: { 'AGENTS.md': before, 'corpus/atoms/AGENTS.md': atomMapFor('AGENTS.md', before) },
    });

    expect(result.code).toBe(1);
    const { problems } = JSON.parse(result.out) as { problems: string[] };
    expect(problems[0]).toContain('The package grows by 3 Gemma tokens');
    expect(problems[1]).toContain('AGENTS.md lost atom');
  });

  test('without arguments the changed instruction documents are checked and others ignored', async () => {
    const result = await run([], {
      changed: 'AGENTS.md\nnotes.md\n\n',
      files: { [`${ROOT}/AGENTS.md`]: before },
      heads: { 'AGENTS.md': before },
      known: ['AGENTS.md', 'skills/x/SKILL.md'],
    });

    expect(result.code).toBe(0);
    expect(JSON.parse(result.out).documents).toEqual([
      { after: words(before), before: words(before), document: 'AGENTS.md' },
    ]);
    expect(result.executor.mock.calls[0]?.[0]).toEqual({
      args: ['diff', '--name-only', '--relative', 'HEAD', '--', '.'],
      command: 'git',
      cwd: ROOT,
    });
  });
});

describe('packageCheck documents', () => {
  test('a document with no HEAD version is flagged and a deleted one counts as empty', async () => {
    const created = await run(['new.md'], { files: { [`${ROOT}/new.md`]: 'fresh words here' } });
    expect(created.code).toBe(1);
    expect(JSON.parse(created.out).problems[0]).toBe(
      'new.md has no HEAD version; its 3 Gemma tokens count as growth.',
    );

    const deleted = await run(['gone.md'], { heads: { 'gone.md': 'old words here' } });
    expect(deleted.code).toBe(0);
    expect(JSON.parse(deleted.out)).toEqual({
      documents: [{ after: 0, before: 3, document: 'gone.md' }],
      problems: [],
    });
  });

  test('a relocated rule is accepted through a trigger and a link to an unchanged reference', async () => {
    const moved = 'Beta rule applies never there.\n';
    const after =
      'Alpha rule applies always here.\n\nRead [it](references/b.md) when beta applies.\n';
    const links = `${after}\nSee [the web](https://example.com/x.md) and [self](AGENTS.md#top).\n`;
    const result = await run(['AGENTS.md'], {
      files: { [`${ROOT}/AGENTS.md`]: links, [`${ROOT}/references/b.md`]: moved },
      heads: { 'AGENTS.md': before, 'corpus/atoms/AGENTS.md': atomMapFor('AGENTS.md', before) },
    });

    const { problems } = JSON.parse(result.out) as { problems: string[] };
    expect(problems.filter((problem) => problem.includes('atom'))).toEqual([]);
  });

  test('a missing linked reference is ignored and an absent atom map skips the atom check', async () => {
    const result = await run(['AGENTS.md'], {
      files: { [`${ROOT}/AGENTS.md`]: 'Only line here.\n\nSee [gone](references/none.md) now.\n' },
      heads: { 'AGENTS.md': 'Only line here.\n\nSee [gone](references/none.md) now.\n' },
    });

    expect(result.code).toBe(0);
  });

  test('a linked document already in the package is not read twice', async () => {
    const reads: string[] = [];
    const out: string[] = [];
    const code = await packageCheck(['AGENTS.md', 'references/b.md'], {
      agentsRoot: ROOT,
      executor: executorFor({}),
      listDocuments: async () => [],
      readText: async (file) => {
        reads.push(file);
        return file.endsWith('AGENTS.md') ? 'See [b](references/b.md) now.\n' : 'b text here\n';
      },
      tokenCounter: async () => words,
      write: (message) => out.push(message),
    });

    expect(code).toBe(1);
    expect(reads.filter((file) => file.endsWith('references/b.md'))).toHaveLength(1);
  });
});

describe('guardOnlyProblems', () => {
  const check = (
    after: string,
    options: {
      readonly counter?: Awaited<
        ReturnType<NonNullable<Parameters<typeof packageCheck>[1]['tokenCounter']>>
      > | null;
      readonly heads?: Record<string, string>;
    } = {},
  ) => {
    const counter = options.counter === undefined ? words : options.counter;
    return guardOnlyProblems('a.md', {
      agentsRoot: ROOT,
      executor: executorFor(
        options.heads ?? { 'a.md': before, 'corpus/atoms/a.md': atomMapFor('a.md', before) },
      ),
      readText: async (file) => (file === `${ROOT}/a.md` ? after : undefined),
      ...(counter === null ? {} : { tokenCounter: async () => counter }),
    });
  };

  test('an equal or shrinking rewrite that keeps every atom has no problem', async () => {
    expect(await check(`${before}\n`)).toEqual([]);
    expect(await check(before, { counter: (text) => (text === before ? 1 : 2) })).toEqual([]);
  });

  test('a rewrite that keeps every atom but adds tokens is refused', async () => {
    expect(await check(`${before}\nGamma rule adds more words.\n`)).toEqual([
      'The package grows by 5 Gemma tokens (10 before, 15 after); an edit must not add tokens.',
    ]);
  });

  test('a missing counter or a counter that failed to load is refused', async () => {
    expect(await check(before, { counter: null })).toEqual([
      'a.md cannot be checked for token growth: no token counter is configured.',
    ]);
    expect(await check(before, { counter: 'no tokenizer' })).toEqual([
      'a.md cannot be checked for token growth: no tokenizer',
    ]);
  });

  test('a document with no atom map at HEAD is refused before any token check', async () => {
    expect(await check(before, { heads: { 'a.md': before } })).toEqual([
      'a.md has no atom map at HEAD, so a guard-only receipt cannot prove no atom was lost.',
    ]);
  });

  test('a lost atom is reported together with growth', async () => {
    const problems = await check(
      'Alpha rule applies always here.\n\nBrand new words fill this up.\n',
    );
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('a.md lost atom');
    expect(problems[1]).toContain('The package grows by');
  });
});
