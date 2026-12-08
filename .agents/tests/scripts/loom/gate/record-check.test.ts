import { describe, expect, mock, test } from 'bun:test';
import * as realPath from 'node:path';
import * as realCounterfactual from '../../../../scripts/loom/gate/counterfactual.js';
import type { CommandResult, CommandSpec } from '../../../../utils/contracts.js';

interface Options {
  after?: string | undefined;
  before?: string | undefined;
  head?: string | undefined;
  readerCode?: number;
  second?: { after?: string; before?: string };
  stderr?: string;
  stdout?: string;
}

// Real implementations are registered so no divergent double leaks into other same-process files.
mock.module('node:path', () => ({ ...realPath, default: realPath }));
mock.module('../../../../../scripts/loom/gate/counterfactual.js', () => realCounterfactual);

const { recordCounterfactual } = await import('../../../../scripts/loom/gate/record-check.js');

const FACT = 'The mode flag is set to `gamma-mode` for every run of the tool.';
const BASE = [
  'Pool values are `alpha`, `bravo`, `charlie`, `delta`, `echo` and `foxtrot` here.',
  FACT,
].join('\n');
const SEED = 99;
const SET = JSON.stringify({
  queries: [
    { evidence: FACT, id: 'train-01', split: 'train' },
    { evidence: 'ignored', id: 'train-02', retired: 'x', split: 'train' },
    { id: 'train-03', split: 'train' },
  ],
});
const PLAN = realCounterfactual.planCounterfactual(BASE, [FACT], SEED);
const EXPECTED = PLAN.probes[0]?.expected ?? 'A';
const WRONG = EXPECTED === 'A' ? 'B' : 'A';

const PLAN2 = realCounterfactual.planCounterfactual(BASE, [FACT], SEED + 1);
const EXPECTED2 = PLAN2.probes[0]?.expected ?? 'A';
const WRONG2 = EXPECTED2 === 'A' ? 'B' : 'A';

const answers = (letter: string): string =>
  JSON.stringify({ answer: letter, query_id: 'cf-1', run: 1 });

const gitResult = (head: string | undefined): CommandResult =>
  head === undefined
    ? { code: 128, stderr: 'no head', stdout: '' }
    : { code: 0, stderr: '', stdout: head };

const input = (documentText: string) => ({
  document: 'AGENTS.md',
  documentText,
  setText: SET,
  work: '/w',
});

const runAnswers = (options: Options, run: number): { after: string; before: string } =>
  run === 0
    ? {
        after: options.after ?? answers(EXPECTED),
        before: options.before ?? answers(EXPECTED),
      }
    : {
        after: options.second?.after ?? answers(EXPECTED2),
        before: options.second?.before ?? answers(EXPECTED2),
      };

const readerResult = (options: Options, files: Map<string, string>, run: number): CommandResult => {
  const code = options.readerCode ?? 0;
  if (code === 0) {
    const { after, before } = runAnswers(options, run);
    files.set('/w/cf-before.answers.jsonl', before);
    files.set('/w/cf-after.answers.jsonl', after);
  }
  return { code, stderr: options.stderr ?? '', stdout: options.stdout ?? '' };
};

const setup = (options: Options) => {
  const files = new Map<string, string>();
  const calls: CommandSpec[] = [];
  let readerRuns = 0;
  const executor = mock(async (spec: CommandSpec): Promise<CommandResult> => {
    calls.push(spec);
    if (spec.command === 'git') {
      return gitResult(options.head);
    }
    readerRuns += 1;
    return readerResult(options, files, readerRuns - 1);
  });
  const deps = {
    agentsRoot: '/root',
    executor,
    now: () => new Date(SEED),
    readText: async (file: string) => files.get(file),
    toolsRoot: '/tools',
    writeText: async (file: string, content: string) => {
      files.set(file, content);
    },
  };
  return { calls, deps, files };
};

describe('recordCounterfactual', () => {
  test('does nothing without a HEAD version or when the text is unchanged', async () => {
    const none = setup({ head: undefined });
    expect(await recordCounterfactual(input(BASE), none.deps)).toEqual({ problems: [] });
    const same = setup({ head: BASE });
    expect(await recordCounterfactual(input(BASE), same.deps)).toEqual({ problems: [] });
    expect(same.calls.every((call) => call.command === 'git')).toBe(true);
  });

  test('does nothing when no fact is eligible', async () => {
    const { calls, deps } = setup({ head: 'Plain text with no facts at all in it.' });
    expect(await recordCounterfactual(input('Different plain text.'), deps)).toEqual({
      problems: [],
    });
    expect(calls).toHaveLength(1);
  });

  test('passes an edit that keeps every counterfactual answer', async () => {
    const { calls, deps, files } = setup({ head: BASE });
    const checked = await recordCounterfactual(input(`${BASE}\nExtra line.`), deps);
    expect(checked.problems).toEqual([]);
    expect(checked.result).toMatchObject({ probes: 1, regressed: [], seed: SEED });
    expect(calls[0]).toMatchObject({ args: ['show', 'HEAD:./AGENTS.md'], cwd: '/root' });
    expect(calls[1]?.args).toEqual([
      '/tools/scripts/loom/runtime/index.ts',
      'batch',
      '/w/cf-batch.json',
    ]);
    const manifest = JSON.parse(files.get('/w/cf-batch.json') ?? '{}') as { items: unknown[] };
    expect(manifest.items).toHaveLength(2);
  });

  test('a passing first seed is not rerun', async () => {
    const { calls, deps } = setup({ head: BASE });
    const checked = await recordCounterfactual(input(`${BASE}\nExtra line.`), deps);
    expect(checked.problems).toEqual([]);
    expect(calls.filter((call) => call.command !== 'git')).toHaveLength(1);
  });

  test('a regression on the first seed is rechecked once and passes on the fresh seed', async () => {
    const { calls, deps } = setup({ after: answers(WRONG), head: BASE });
    const checked = await recordCounterfactual(input(`${BASE}\nExtra line.`), deps);
    expect(checked.problems).toEqual([]);
    expect(checked.result).toMatchObject({ regressed: [], seed: SEED + 1 });
    expect(calls.filter((call) => call.command !== 'git')).toHaveLength(2);
  });

  test('a regression on both seeds is rejected once, naming both seeds, with no third run', async () => {
    const { calls, deps } = setup({
      after: answers(WRONG),
      head: BASE,
      second: { after: answers(WRONG2) },
    });
    const checked = await recordCounterfactual(input(`${BASE}\nExtra line.`), deps);
    expect(checked.problems).toHaveLength(1);
    expect(checked.problems[0]).toContain(`seed ${SEED}`);
    expect(checked.problems[0]).toContain(`seed ${SEED + 1}`);
    expect(checked.problems[0]).toContain('cf-1');
    expect(calls.filter((call) => call.command !== 'git')).toHaveLength(2);
  });

  test('throws when the reader fails, with the sandbox hint for a missing adapter', async () => {
    const adapter = setup({
      head: BASE,
      readerCode: 2,
      stdout: '{"data":{"reason":"no-adapter"}}',
    });
    await expect(recordCounterfactual(input(`${BASE}\nX.`), adapter.deps)).rejects.toThrow(
      'no GPU adapter',
    );
    const plain = setup({ head: BASE, readerCode: 1, stderr: ' boom ' });
    await expect(recordCounterfactual(input(`${BASE}\nX.`), plain.deps)).rejects.toThrow(
      'during the counterfactual check: boom',
    );
    const silent = setup({ head: BASE, readerCode: 1, stdout: 'only stdout' });
    await expect(recordCounterfactual(input(`${BASE}\nX.`), silent.deps)).rejects.toThrow(
      'only stdout',
    );
  });

  test('throws when the reader wrote no answers', async () => {
    const { deps, files } = setup({ head: BASE });
    const base = deps.executor.getMockImplementation() as typeof deps.executor;
    deps.executor.mockImplementation(async (spec) => {
      const result = await base(spec);
      files.delete('/w/cf-after.answers.jsonl');
      return result;
    });
    await expect(recordCounterfactual(input(`${BASE}\nX.`), deps)).rejects.toThrow(
      'no counterfactual answers',
    );
  });
});
