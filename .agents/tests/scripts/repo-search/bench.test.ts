import { afterEach, expect, mock, test } from 'bun:test';
import * as realOs from 'node:os';

import {
  type BenchDependencies,
  type BenchRow,
  type BenchRun,
  compareRuns,
  createCommand,
  parseQueries,
  type QueryRow,
  rankedPaths,
  runBenchmark,
  searchVia,
  summarize,
} from '../../../scripts/repo-search/bench.js';
import type { CliContext } from '../../../utils/cli/context.js';
import { runCommand } from '../../../utils/cli/index.js';
import type { RepoSearchEnvelope, RepoSearchResult } from '../../../utils/repo-search/index.js';
import { probeRepoSearchTransport } from '../../../utils/repo-search/transport.js';

mock.module('node:os', () => realOs);

afterEach(() => {
  process.exitCode = undefined;
});

const ROOT = '/work/repo';

const envelopeOf = (
  results: readonly RepoSearchResult[],
  fallbackReason: RepoSearchEnvelope['reliability']['fallbackReason'] = null,
): RepoSearchEnvelope => ({
  attempts: [],
  found: results.length > 0,
  next: [],
  ok: true,
  query: { index: null, input: ['q'], root: ROOT },
  reliability: {
    backend: null,
    caveats: [],
    fallbackReason,
    indexedAt: null,
    note: '',
    refreshed: false,
  },
  results,
  source: 'graph',
  status: results.length > 0 ? 'found' : 'empty',
  transport: 'cli',
  verb: 'search',
});

const execute = async (args: readonly string[], overrides: Partial<BenchDependencies>) => {
  const out: string[] = [];
  const err: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: (message) => err.push(message),
  };
  const code = await runCommand(createCommand(overrides), args, context);
  return { code, err, out };
};

const jsonl = (rows: readonly QueryRow[]): string =>
  `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;

const queryOf = (overrides: Partial<QueryRow> = {}): QueryRow => ({
  expected: ['src/a.ts'],
  id: 'q01',
  kind: 'identifier',
  language: 'typescript',
  query: 'alpha',
  root: ROOT,
  ...overrides,
});

const resultOf = (location: string | null, detail: string | null = null): RepoSearchResult => ({
  detail,
  kind: 'symbol',
  location,
  name: 'name',
});

const rowOf = (overrides: Partial<BenchRow> = {}): BenchRow => ({
  bytes: 100,
  elapsedMs: 10,
  expected: ['src/a.ts'],
  fallbackReason: null,
  hit1: true,
  hit3: true,
  hit8: true,
  id: 'q01',
  kind: 'identifier',
  language: 'typescript',
  root: ROOT,
  source: 'graph',
  ...overrides,
});

const runOf = (indexed: readonly BenchRow[], fallback: readonly BenchRow[] = []): BenchRun => ({
  fallback,
  indexed,
  summary: { fallback: summarize(fallback), indexed: summarize(indexed) },
});

test('parseQueries reads rows, skips blank lines, and rejects malformed rows', () => {
  expect(
    parseQueries(`\n${jsonl([queryOf(), queryOf({ id: 'q02' })])}\n`).map((row) => row.id),
  ).toEqual(['q01', 'q02']);
  expect(() => parseQueries(JSON.stringify({ ...queryOf(), query: '' }))).toThrow('Query row 1');
  expect(() => parseQueries(JSON.stringify({ ...queryOf(), expected: [] }))).toThrow('Query row 1');
  expect(() => parseQueries(JSON.stringify({ ...queryOf(), expected: [1] }))).toThrow(
    'Query row 1',
  );
  expect(() => parseQueries(JSON.stringify({ ...queryOf(), expected: 'src/a.ts' }))).toThrow(
    'Query row 1',
  );
});

test('rankedPaths keeps answer order, strips root and line suffixes, and mines detail paths', () => {
  const envelope = envelopeOf([
    resultOf(`${ROOT}/src/a.ts:12`),
    resultOf('./src/b.ts:3-9'),
    resultOf('src/a.ts:40'),
    resultOf(null, 'see docs/x.md and lib/y.py:3'),
    resultOf(null, null),
  ]);
  expect(rankedPaths(envelope, ROOT)).toEqual(['src/a.ts', 'src/b.ts', 'docs/x.md', 'lib/y.py']);
});

test('summarize groups by language with hit counts and medians', () => {
  const rows = [
    rowOf({ bytes: 10, elapsedMs: 1, hit1: false }),
    rowOf({ bytes: 30, elapsedMs: 3, hit3: false }),
    rowOf({ bytes: 20, elapsedMs: 2, language: 'php' }),
  ];
  const summary = summarize(rows);
  expect(Object.keys(summary)).toEqual(['all', 'php', 'typescript']);
  expect(summary.all).toEqual({ hit1: 2, hit3: 2, hit8: 3, medianBytes: 20, medianMs: 2, rows: 3 });
  expect(summary.typescript).toEqual({
    hit1: 1,
    hit3: 1,
    hit8: 2,
    medianBytes: 20,
    medianMs: 2,
    rows: 2,
  });
  expect(summarize([]).all?.medianBytes).toBe(0);
});

test('runBenchmark measures every row and replays only the fallback root with the transport off', async () => {
  const clock = [0, 5, 10, 17, 20, 21];
  const search = mock(async (_root: string, query: string, _forceNone: boolean) =>
    envelopeOf(
      query === 'alpha' ? [resultOf('src/a.ts:1')] : [resultOf('src/z.ts:1')],
      'refresh-timeout',
    ),
  );
  const dependencies: BenchDependencies = {
    now: () => clock.shift() ?? 0,
    read: mock(),
    search,
    write: mock(),
  };
  const queries = [queryOf(), queryOf({ id: 'q02', query: 'beta', root: '/other' })];
  const run = await runBenchmark(queries, ROOT, dependencies);
  expect(search.mock.calls.map((call) => [call[0], call[1], call[2]])).toEqual([
    [ROOT, 'alpha', false],
    ['/other', 'beta', false],
    [ROOT, 'alpha', true],
  ]);
  expect(run.indexed.map((row) => [row.id, row.hit1, row.elapsedMs, row.fallbackReason])).toEqual([
    ['q01', true, 5, 'refresh-timeout'],
    ['q02', false, 7, 'refresh-timeout'],
  ]);
  expect(run.fallback.map((row) => [row.id, row.hit8, row.elapsedMs])).toEqual([['q01', true, 1]]);
  expect(run.summary.indexed.all?.hit1).toBe(1);
  expect(run.summary.fallback.all?.rows).toBe(1);
  expect(run.indexed[0]?.bytes).toBeGreaterThan(0);
  const none = await runBenchmark(queries, undefined, dependencies);
  expect(none.fallback).toEqual([]);
});

test('compareRuns accepts a smaller answer that keeps hit at 3', () => {
  const before = runOf([rowOf({ bytes: 300 }), rowOf({ bytes: 500, language: 'php' })], [rowOf()]);
  const after = runOf(
    [rowOf({ bytes: 100 }), rowOf({ bytes: 120, language: 'php' })],
    [rowOf(), rowOf()],
  );
  const comparison = compareRuns(before, after);
  expect(comparison.accepted).toBe(true);
  expect(comparison.fallback).toEqual({ hit3After: 2, hit3Before: 1 });
  expect(comparison.groups.find((group) => group.group === 'all')).toMatchObject({
    medianBytesAfter: 110,
    medianBytesBefore: 400,
    ok: true,
  });
});

test('compareRuns rejects a lost language group or bytes that did not fall', () => {
  const before = runOf([rowOf({ bytes: 300 }), rowOf({ bytes: 500, language: 'php' })]);
  const lost = runOf([rowOf({ bytes: 100 }), rowOf({ bytes: 100, hit3: false, language: 'php' })]);
  const lostResult = compareRuns(before, lost);
  expect(lostResult.accepted).toBe(false);
  expect(lostResult.groups.find((group) => group.group === 'php')?.ok).toBe(false);
  const same = runOf([rowOf({ bytes: 300 }), rowOf({ bytes: 500, language: 'php' })]);
  const sameResult = compareRuns(before, same);
  expect(sameResult.accepted).toBe(false);
  expect(sameResult.groups.find((group) => group.group === 'all')?.ok).toBe(false);
  expect(sameResult.groups.find((group) => group.group === 'php')?.ok).toBe(true);
  expect(compareRuns(before, runOf([])).accepted).toBe(false);
});

test('searchVia forwards the query and disables the transport only when asked', async () => {
  const envelope = envelopeOf([resultOf('src/a.ts:1')]);
  const execute = mock(async (_request: unknown, dependencies: { probe: unknown }) => {
    void dependencies;
    return { envelope, failed: false };
  });
  const search = searchVia(execute as never);
  expect(await search(ROOT, 'alpha', false)).toBe(envelope);
  const [request, live] = execute.mock.calls[0] ?? [];
  expect(request).toEqual({ queries: ['alpha'], root: ROOT, verb: 'search' });
  expect((live as { probe: unknown }).probe).toBe(probeRepoSearchTransport);
  await search(ROOT, 'alpha', true);
  const second = execute.mock.calls[1]?.[1] as { probe: () => Promise<{ transport: unknown }> };
  const forced = second.probe;
  expect((await forced()).transport).toBeNull();
});

test('run command writes the result file and reports row counts', async () => {
  const write = mock(async () => undefined);
  const read = mock(async () => jsonl([queryOf(), queryOf({ id: 'q02', root: '/other' })]));
  const search = mock(async () => envelopeOf([resultOf('src/a.ts:1')]));
  const { code, out } = await execute(
    ['run', '/in/queries.jsonl', '/out/before.json', '--fallback-root', ROOT],
    { now: () => 0, read, search, write },
  );
  expect(code).toBe(0);
  expect(read).toHaveBeenCalledWith('/in/queries.jsonl');
  expect(JSON.parse(out[0] ?? '{}').data).toEqual({
    fallbackRows: 1,
    indexedRows: 2,
    outputPath: '/out/before.json',
  });
  const [path, content] = write.mock.calls[0] as unknown as [string, string];
  expect(path).toBe('/out/before.json');
  expect(content.endsWith('\n')).toBe(true);
  expect((JSON.parse(content) as BenchRun).fallback).toHaveLength(1);
});

test('run command defaults to no fallback pass and rejects relative paths', async () => {
  const write = mock(async () => undefined);
  const read = mock(async () => jsonl([queryOf()]));
  const search = mock(async () => envelopeOf([]));
  const ok = await execute(['/in/q.jsonl', '/out/r.json'], { now: () => 0, read, search, write });
  expect(ok.code).toBe(0);
  expect(JSON.parse(ok.out[0] ?? '{}').data.fallbackRows).toBe(0);
  const badIn = await execute(['run', 'q.jsonl', '/out/r.json'], { read, search, write });
  expect(badIn.code).not.toBe(0);
  expect(badIn.out.join('')).toContain('The queries path must be an absolute path.');
  const badOut = await execute(['run', '/in/q.jsonl', 'r.json'], { read, search, write });
  expect(badOut.code).not.toBe(0);
  expect(badOut.out.join('')).toContain('The output path must be an absolute path.');
  expect(write).toHaveBeenCalledTimes(1);
});

test('compare command prints an accepted comparison and fails a rejected one', async () => {
  const before = runOf([rowOf({ bytes: 300 })]);
  const better = runOf([rowOf({ bytes: 100 })]);
  const worse = runOf([rowOf({ bytes: 100, hit3: false })]);
  const files: Record<string, string> = {
    '/r/after-bad.json': JSON.stringify(worse),
    '/r/after.json': JSON.stringify(better),
    '/r/before.json': JSON.stringify(before),
  };
  const read = mock(async (path: string) => files[path] ?? '');
  const accepted = await execute(['compare', '/r/before.json', '/r/after.json'], { read });
  expect(accepted.code).toBe(0);
  expect(JSON.parse(accepted.out[0] ?? '{}').data.accepted).toBe(true);
  const rejected = await execute(['compare', '/r/before.json', '/r/after-bad.json'], { read });
  expect(rejected.code).toBe(1);
  expect(rejected.out.join('')).toContain('lost a language group');
  const relative = await execute(['compare', 'before.json', '/r/after.json'], { read });
  expect(relative.out.join('')).toContain('The before path must be an absolute path.');
  const relativeAfter = await execute(['compare', '/r/before.json', 'after.json'], { read });
  expect(relativeAfter.out.join('')).toContain('The after path must be an absolute path.');
});
