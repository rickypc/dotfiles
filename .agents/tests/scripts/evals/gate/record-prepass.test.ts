import { describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { GateDependencies } from '../../../../scripts/evals/gate/index.js';
import type { CommandResult, CommandSpec } from '../../../../utils/contracts.js';
import { formatJson } from '../../../../utils/json-format.js';

const { receiptPathFor, record } = await import('../../../../scripts/evals/gate/index.js');

const ROOT = '/agents';
const DOCUMENT = 'skills/aidp/SKILL.md';
const SET = 'skills/aidp/evals/comprehension/SKILL.json';
const RECEIPT = receiptPathFor(DOCUMENT);
const MAP = 'corpus/skills/aidp/atoms/SKILL.md';
const ROOT_MANIFEST = 'corpus/manifest.json';
const SKILL_MANIFEST = 'corpus/skills/aidp/manifest.json';
const OK: CommandResult = { code: 0, stderr: '', stdout: '' };
const DOCUMENT_TEXT =
  '# Rules\n\nAlways answer in English. Never skip the final gate.\n\nKeep replies short.\n';
const EVIDENCE = ['Always answer in English.', 'Never skip the final gate.', 'Keep replies short.'];
const MEASURE = JSON.stringify({
  measurement: {
    trainQueries: [
      { id: 't1', passed: true },
      { id: 't2', passed: true },
    ],
    validation: { passedQueries: 2, totalQueries: 3 },
  },
});

interface Harness {
  readonly deps: GateDependencies;
  readonly executor: ReturnType<typeof mock>;
  readonly files: Map<string, string>;
  readonly output: string[];
  readonly writeText: ReturnType<typeof mock>;
}

const probeSet = (evidences: readonly string[]): string =>
  JSON.stringify({
    queries: [
      { evidence: evidences[0], id: 't1', split: 'train' },
      { evidence: evidences[1], id: 't2', split: 'train' },
      { evidence: evidences[2], id: 'v1', split: 'validation' },
    ],
    target: '../../SKILL.md',
  });

const readerCalls = (harness: Harness): number =>
  harness.executor.mock.calls.filter(([spec]) =>
    (spec as CommandSpec).args.some(
      (arg) => arg === 'bundle' || arg.endsWith('/loom/runtime/index.ts'),
    ),
  ).length;

const rootManifest = (): string =>
  formatJson({
    owners: [
      {
        artifacts: { atoms: [], comprehension: [SET] },
        directory: 'evals/skills/aidp/',
        id: 'skill:aidp',
        requiredLanes: ['atoms'],
      },
    ],
    policy: {
      atomChecks: { duplicateReportOnly: true, duplicateSimilarity: 0.5, maxDocumentChars: 45000 },
    },
  });

const makeHarness = (
  options: {
    readonly biomeCode?: number;
    readonly document?: string;
    readonly evidences?: readonly string[];
    readonly owner?: boolean;
  } = {},
): Harness => {
  const files = new Map<string, string>([
    [path.join(ROOT, DOCUMENT), options.document ?? DOCUMENT_TEXT],
    [path.join(ROOT, SET), probeSet(options.evidences ?? EVIDENCE)],
  ]);
  if (options.owner !== false) {
    files.set(path.join(ROOT, ROOT_MANIFEST), rootManifest());
    files.set(
      path.join(ROOT, SKILL_MANIFEST),
      formatJson({ artifacts: { atoms: [] }, sources: [] }),
    );
  }
  const output: string[] = [];
  const executor = mock(async (spec: CommandSpec): Promise<CommandResult> => {
    if (spec.args.includes('biome')) {
      return { ...OK, code: options.biomeCode ?? 0 };
    }
    if (spec.command === 'git') {
      return { ...OK, code: 128 };
    }
    if (spec.args.includes('bundle')) {
      return { ...OK, stdout: '{"bundle":true}' };
    }
    if (spec.args.includes('measure')) {
      return { ...OK, stdout: MEASURE };
    }
    files.set('/work/answers.jsonl', '{"answer":"B","query_id":"t1","run":1}\n');
    return OK;
  });
  const writeText = mock(async (file: string, content: string) => {
    files.set(file, content);
  });
  const deps: GateDependencies = {
    agentsRoot: ROOT,
    executor,
    freeMemory: () => 8 * 1024 ** 3,
    instanceEstimateBytes: async () => 2.5 * 1024 ** 3,
    listDirectory: async () => [],
    makeTempDir: async () => '/work',
    now: () => new Date('2026-11-14T18:00:00.000Z'),
    readText: async (file: string) => files.get(file),
    sha256: (text: string) => `h(${text})`,
    toolsRoot: ROOT,
    write: (message: string) => {
      output.push(message);
    },
    writeText,
  };
  return { deps, executor, files, output, writeText };
};

const writtenPaths = (harness: Harness): string[] =>
  harness.writeText.mock.calls
    .map(([file]) => String(file))
    .filter((file) => file.startsWith(ROOT));

describe('record pre-pass', () => {
  test('a stale owner is refreshed with write before the reader measures', async () => {
    const harness = makeHarness();
    let mapAtBundle: boolean | undefined;
    const inner = harness.executor.getMockImplementation() as (
      spec: CommandSpec,
    ) => Promise<CommandResult>;
    harness.executor.mockImplementation(async (spec: CommandSpec) => {
      if (spec.args.includes('bundle') && mapAtBundle === undefined) {
        mapAtBundle = harness.files.has(path.join(ROOT, MAP));
      }
      return inner(spec);
    });

    expect(await record([DOCUMENT], {}, harness.deps)).toBe(0);

    expect(mapAtBundle).toBe(true);
    expect(writtenPaths(harness)).toEqual([
      path.join(ROOT, MAP),
      path.join(ROOT, ROOT_MANIFEST),
      path.join(ROOT, SKILL_MANIFEST),
      path.join(ROOT, RECEIPT),
    ]);
    expect(harness.files.get(path.join(ROOT, MAP))).toContain('Atoms for `skills/aidp/SKILL.md`');
    // The manifest records its atom maps in the frozen namespace.
    expect(harness.files.get(path.join(ROOT, SKILL_MANIFEST))).toContain(
      MAP.replace('corpus/', 'evals/'),
    );
  });

  test('a fresh owner writes nothing but the receipt', async () => {
    const first = makeHarness();
    expect(await record([DOCUMENT], {}, first.deps)).toBe(0);
    const second = makeHarness();
    for (const [file, text] of first.files) {
      second.files.set(file, text);
    }
    second.files.delete(path.join(ROOT, RECEIPT));

    expect(await record([DOCUMENT], {}, second.deps)).toBe(0);

    expect(writtenPaths(second)).toEqual([path.join(ROOT, RECEIPT)]);
  });

  test('several deterministic findings print once with their fixes and the reader never runs', async () => {
    const longLine = `${'Always answer in English. '.repeat(6)}Never skip the final gate.`;
    const harness = makeHarness({
      biomeCode: 1,
      document: `# Rules\n\n${longLine}\n\nKeep replies short.\n`,
      evidences: [
        'Always answer in English.',
        'Never skip the final gate.',
        'Text that is absent.',
      ],
    });

    expect(await record([DOCUMENT], {}, harness.deps)).toBe(1);

    const output = harness.output.join('');
    expect(output.match(/PREFLIGHT /gu)).toHaveLength(1);
    expect(output).toContain('orphan-probe');
    expect(output).toContain('reflow the document first');
    expect(output).toContain(`bun x biome format --write ${DOCUMENT}`);
    expect(output.match(/ fix: /gu)?.length).toBeGreaterThanOrEqual(3);
    expect(readerCalls(harness)).toBe(0);
    expect(writtenPaths(harness)).not.toContain(path.join(ROOT, RECEIPT));
  });

  test('a retired atom without a retirement record is listed with its fix', async () => {
    const first = makeHarness();
    expect(await record([DOCUMENT], {}, first.deps)).toBe(0);
    const second = makeHarness({
      document: DOCUMENT_TEXT.replace('Keep replies short.', 'Stay concise.'),
      evidences: [...EVIDENCE.slice(0, 2), 'Stay concise.'],
    });
    second.files.set(path.join(ROOT, MAP), first.files.get(path.join(ROOT, MAP)) ?? '');

    expect(await record([DOCUMENT], {}, second.deps)).toBe(1);

    const output = second.output.join('');
    expect(output).toContain('unrecorded-retirement');
    expect(output).toContain('resolve it in skills/aidp/SKILL.md, then record again');
    expect(readerCalls(second)).toBe(0);
  });

  test('a target no owner serves skips the refresh and reports it', async () => {
    const harness = makeHarness({ owner: false });

    expect(await record([DOCUMENT], {}, harness.deps)).toBe(0);

    expect(harness.output.join('')).toContain(`no atom owner serves ${SET}`);
    expect(writtenPaths(harness)).toEqual([path.join(ROOT, RECEIPT)]);
  });
});
