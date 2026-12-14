import { tmpdir } from 'node:os';
import type { CommandBody, CommandDeclaration } from '../../utils/cli/declaration.js';
import { CliError } from '../../utils/cli/errors.js';
import { runMain } from '../../utils/cli/index.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import { nodeFileSystem, readText, writeText } from '../../utils/filesystem.js';
import { bunExecutor } from '../../utils/process.js';
import {
  condenseRepoSearchEnvelope,
  type RepoSearchEnvelope,
} from '../../utils/repo-search/index.js';
import { probeRepoSearchTransport } from '../../utils/repo-search/transport.js';
import { executeRepoSearch } from './index.js';

export interface BenchDependencies {
  readonly now: () => number;
  readonly read: (path: string) => Promise<string>;
  readonly search: (root: string, query: string, forceNone: boolean) => Promise<RepoSearchEnvelope>;
  readonly write: (path: string, content: string) => Promise<void>;
}

export interface BenchGroup {
  readonly hit1: number;
  readonly hit3: number;
  readonly hit8: number;
  readonly medianBytes: number;
  readonly medianMs: number;
  readonly rows: number;
}

export interface BenchRow {
  readonly bytes: number;
  readonly elapsedMs: number;
  readonly expected: readonly string[];
  readonly fallbackReason: string | null;
  readonly hit1: boolean;
  readonly hit3: boolean;
  readonly hit8: boolean;
  readonly id: string;
  readonly kind: string;
  readonly language: string;
  readonly root: string;
  readonly source: string;
}

export interface BenchRun {
  readonly fallback: readonly BenchRow[];
  readonly indexed: readonly BenchRow[];
  readonly summary: {
    readonly fallback: Readonly<Record<string, BenchGroup>>;
    readonly indexed: Readonly<Record<string, BenchGroup>>;
  };
}

export interface Comparison {
  readonly accepted: boolean;
  readonly fallback: { readonly hit3After: number; readonly hit3Before: number };
  readonly groups: readonly ComparisonGroup[];
}

export interface ComparisonGroup {
  readonly group: string;
  readonly hit3After: number;
  readonly hit3Before: number;
  readonly medianBytesAfter: number;
  readonly medianBytesBefore: number;
  readonly ok: boolean;
}

export interface QueryRow {
  readonly expected: readonly string[];
  readonly id: string;
  readonly kind: string;
  readonly language: string;
  readonly query: string;
  readonly root: string;
}

const ALL = 'all';
const PATH_PATTERN = /(?:[\w.@-]+\/)+[\w.@-]+\.\w+/gu;

const bytesOf = (groups: Readonly<Record<string, BenchGroup>>, group: string): number =>
  groups[group]?.medianBytes ?? 0;

const hit3Of = (groups: Readonly<Record<string, BenchGroup>>, group: string): number =>
  groups[group]?.hit3 ?? 0;

const compareGroup = (before: BenchRun, after: BenchRun, group: string): ComparisonGroup => {
  const hit3Before = hit3Of(before.summary.indexed, group);
  const hit3After = hit3Of(after.summary.indexed, group);
  const medianBytesBefore = bytesOf(before.summary.indexed, group);
  const medianBytesAfter = bytesOf(after.summary.indexed, group);
  return {
    group,
    hit3After,
    hit3Before,
    medianBytesAfter,
    medianBytesBefore,
    ok: hit3After >= hit3Before && (group === ALL ? medianBytesAfter < medianBytesBefore : true),
  };
};

/** Accepts when no language group lost hit at 3 and the overall median default bytes fell. */
export const compareRuns = (before: BenchRun, after: BenchRun): Comparison => {
  const groups = Object.keys(before.summary.indexed).map((group) =>
    compareGroup(before, after, group),
  );
  return {
    accepted: groups.every((group) => group.ok),
    fallback: {
      hit3After: hit3Of(after.summary.fallback, ALL),
      hit3Before: hit3Of(before.summary.fallback, ALL),
    },
    groups,
  };
};

const hitAt = (paths: readonly string[], expected: readonly string[], limit: number): boolean =>
  paths.slice(0, limit).some((path) => expected.includes(path));

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
};

const groupOf = (rows: readonly BenchRow[]): BenchGroup => ({
  hit1: rows.filter((row) => row.hit1).length,
  hit3: rows.filter((row) => row.hit3).length,
  hit8: rows.filter((row) => row.hit8).length,
  medianBytes: median(rows.map((row) => row.bytes)),
  medianMs: median(rows.map((row) => row.elapsedMs)),
  rows: rows.length,
});

const normalizePath = (path: string, root: string): string =>
  path.replace(`${root}/`, '').replace(/^\.\//u, '');

const parseQueryRow = (line: string, index: number): QueryRow => {
  const value: Partial<Record<keyof QueryRow, unknown>> = JSON.parse(line);
  const { expected, id, kind, language, query, root } = value;
  if (
    !(isText(id) && isText(kind) && isText(language) && isText(query) && isText(root))
    || !Array.isArray(expected)
    || expected.length === 0
    || !expected.every(isText)
  ) {
    throw new UsageError(`Query row ${index + 1} needs id, root, language, kind, query, expected.`);
  }
  return { expected, id, kind, language, query, root };
};

export const parseQueries = (text: string): readonly QueryRow[] =>
  text
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map(parseQueryRow);

const resultPaths = (result: RepoSearchEnvelope['results'][number]): readonly string[] =>
  result.location === null
    ? (result.detail?.match(PATH_PATTERN) ?? [])
    : [result.location.replace(/:\d+(?:-\d+)?$/u, '')];

/** The distinct file paths of an envelope in answer order; one blob contributes every path in it. */
export const rankedPaths = (envelope: RepoSearchEnvelope, root: string): readonly string[] => [
  ...new Set(envelope.results.flatMap(resultPaths).map((path) => normalizePath(path, root))),
];

const measure = async (
  query: QueryRow,
  forceNone: boolean,
  dependencies: BenchDependencies,
): Promise<BenchRow> => {
  const started = dependencies.now();
  const envelope = await dependencies.search(query.root, query.query, forceNone);
  const elapsedMs = dependencies.now() - started;
  const paths = rankedPaths(envelope, query.root);
  const printed = JSON.stringify(condenseRepoSearchEnvelope(envelope), null, 2);
  return {
    bytes: printed.length,
    elapsedMs,
    expected: query.expected,
    fallbackReason: envelope.reliability.fallbackReason,
    hit1: hitAt(paths, query.expected, 1),
    hit3: hitAt(paths, query.expected, 3),
    hit8: hitAt(paths, query.expected, 8),
    id: query.id,
    kind: query.kind,
    language: query.language,
    root: query.root,
    source: envelope.source,
  };
};

const measureAll = async (
  queries: readonly QueryRow[],
  forceNone: boolean,
  dependencies: BenchDependencies,
): Promise<readonly BenchRow[]> => {
  const rows: BenchRow[] = [];
  for (const query of queries) {
    rows.push(await measure(query, forceNone, dependencies));
  }
  return rows;
};

export const searchVia =
  (execute: typeof executeRepoSearch): BenchDependencies['search'] =>
  async (root, query, forceNone) => {
    const { envelope } = await execute(
      { queries: [query], root, verb: 'search' },
      {
        executor: bunExecutor,
        probe: forceNone
          ? () => probeRepoSearchTransport({ force: 'none' })
          : probeRepoSearchTransport,
        read: readText.bind(undefined, nodeFileSystem),
        temporaryDirectory: tmpdir(),
      },
    );
    return envelope;
  };

export const summarize = (rows: readonly BenchRow[]): Readonly<Record<string, BenchGroup>> => {
  const languages = [...new Set(rows.map((row) => row.language))].sort();
  return Object.fromEntries([
    [ALL, groupOf(rows)],
    ...languages.map((language) => [
      language,
      groupOf(rows.filter((row) => row.language === language)),
    ]),
  ]);
};

export const runBenchmark = async (
  queries: readonly QueryRow[],
  fallbackRoot: string | undefined,
  dependencies: BenchDependencies,
): Promise<BenchRun> => {
  const indexed = await measureAll(queries, false, dependencies);
  const fallback = await measureAll(
    queries.filter((query) => query.root === fallbackRoot),
    true,
    dependencies,
  );
  return {
    fallback,
    indexed,
    summary: { fallback: summarize(fallback), indexed: summarize(indexed) },
  };
};

const defaultDependencies: BenchDependencies = {
  now: Date.now,
  read: readText.bind(undefined, nodeFileSystem),
  search: searchVia(executeRepoSearch),
  write: writeText.bind(undefined, nodeFileSystem),
};

const readRun = async (path: string, dependencies: BenchDependencies): Promise<BenchRun> =>
  JSON.parse(await dependencies.read(path));

const requireAbsolute = (path: string | undefined, label: string): string => {
  if (!path?.startsWith('/')) {
    throw new UsageError(`${label} must be an absolute path.`);
  }
  return path;
};

const compareBody = (dependencies: BenchDependencies): CommandBody<unknown> => ({
  arity: [2, 2],
  positionals: '<absolute-before-json> <absolute-after-json>',
  run: async (input) => {
    const before = await readRun(
      requireAbsolute(input.positionals[0], 'The before path'),
      dependencies,
    );
    const after = await readRun(
      requireAbsolute(input.positionals[1], 'The after path'),
      dependencies,
    );
    const comparison = compareRuns(before, after);
    if (!comparison.accepted) {
      throw new CliError(
        'The after run lost a language group or did not cut median bytes.',
        1,
        comparison,
      );
    }
    return comparison;
  },
  summary: 'Compare two benchmark result files against the acceptance rule.',
});

const runBody = (dependencies: BenchDependencies): CommandBody<unknown> => ({
  arity: [2, 2],
  options: {
    'fallback-root': {
      description: 'Also run the rows of this root with the transport disabled.',
      type: 'string',
      value: '<absolute-root>',
    },
  },
  positionals: '<absolute-queries-jsonl> <absolute-output-json>',
  run: async (input) => {
    const queriesPath = requireAbsolute(input.positionals[0], 'The queries path');
    const outputPath = requireAbsolute(input.positionals[1], 'The output path');
    const fallbackRoot = input.values['fallback-root'];
    const queries = parseQueries(await dependencies.read(queriesPath));
    const run = await runBenchmark(
      queries,
      typeof fallbackRoot === 'string' ? fallbackRoot : undefined,
      dependencies,
    );
    await dependencies.write(outputPath, `${JSON.stringify(run, null, 2)}\n`);
    return { fallbackRows: run.fallback.length, indexedRows: run.indexed.length, outputPath };
  },
  summary: 'Run the repo-search benchmark corpus and write one result file.',
});

export const createCommand = (
  overrides: Partial<BenchDependencies> = {},
): CommandDeclaration<unknown> => {
  const dependencies = { ...defaultDependencies, ...overrides };
  return {
    commands: { compare: compareBody(dependencies), run: runBody(dependencies) },
    defaultCommand: 'run',
    script: 'scripts/repo-search/bench.ts',
    summary: 'Benchmark repo-search discovery before and after a change.',
  };
};

export const command = createCommand();

void runMain(command, import.meta.main);
