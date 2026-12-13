// biome-ignore-all lint/style/noExcessiveLinesPerFile: the deterministic search and read pipelines stay one cohesive contract module.
import { createHash } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  type BinaryHeadReader,
  defaultBinaryHeadReader,
  isBinaryContent,
  runBinaryGate,
  runExplicitBinaryTarget,
} from '../binary/router.js';
import { errorMessage } from '../cli/errors.js';
import type { CommandExecutor } from '../process.js';
import {
  detailMaxChars,
  rankedRgSearch,
  resultsPerSlot,
  type SearchAttempt,
  type SearchFallbackReceipt,
  skippedRgAttempts,
} from '../search-fallback.js';
import {
  ensureFreshIndex,
  type FallbackReason,
  type FreshnessDependencies,
  reasonFor,
  runIndexJob,
} from './freshness.js';
import {
  type RepoSearchBackendCall,
  type RepoSearchBackendResult,
  type RepoSearchTransport,
  redactBackendStorePaths,
} from './transport.js';

/** One envelope attempt in condensed form: strategy code plus a compact status string. */
export interface CondensedSearchAttempt {
  readonly status: string;
  readonly strategy: string;
}

interface DirectoryListing {
  readonly caveats: readonly string[];
  readonly results: readonly RepoSearchResult[];
}

interface IndexState {
  readonly attempts: readonly SearchAttempt[];
  readonly caveats: readonly string[];
  readonly index: string | null;
  readonly indexedAt: string | null;
  readonly listFailed: boolean;
  readonly usable: boolean;
}

interface ParsedIndexStatus {
  readonly indexedAt: string | null;
  readonly ready: boolean;
  readonly rootPath: string | null;
}

interface ParsedRow {
  readonly file: string;
  readonly label: string;
  readonly lines: string;
  readonly qn: string;
  /** The backend BM25 rank column; empty for code-search rows, which carry none. */
  readonly rank: string;
}

interface ParsedSearchCode {
  readonly hasMore: boolean;
  readonly rows: readonly ParsedRow[];
}

interface ParsedSearchGraph {
  readonly hasMore: boolean;
  readonly rows: readonly ParsedRow[];
}

/** The unified response contract with attempts condensed to strategy codes. */
export interface RepoSearchCondensedEnvelope extends Omit<RepoSearchEnvelope, 'attempts'> {
  readonly attempts: readonly CondensedSearchAttempt[];
}

export interface RepoSearchDiscoverRequest {
  readonly allowedRoots: readonly string[];
  readonly discoveryMode?: 'indexed-project' | 'private-kb-local';
  readonly executor: CommandExecutor;
  readonly freshness?: FreshnessDependencies;
  readonly indexHint?: string;
  readonly probe?: SearchAttempt;
  readonly query: string;
  /** Restores the unfiltered staged sweep (ignore-file transparency, no extra excludes). */
  readonly raw?: boolean;
  readonly root: string;
  /** Overrides the spill writer for the staged-fallback full-output file. */
  readonly spillWrite?: (path: string, content: string) => Promise<void>;
  readonly transport: RepoSearchTransport | null;
}

/** The one unified JSON response contract every route returns. */
export interface RepoSearchEnvelope {
  readonly attempts: readonly SearchAttempt[];
  readonly found: boolean;
  readonly next: readonly string[];
  readonly ok: boolean;
  readonly query: {
    readonly index: string | null;
    readonly input: readonly string[];
    readonly root: string;
  };
  readonly reliability: RepoSearchReliability;
  readonly results: readonly RepoSearchResult[];
  readonly source: 'binary' | 'code' | 'fallback' | 'file' | 'graph' | 'none' | 'symbol';
  readonly status: 'empty' | 'error' | 'found';
  readonly transport: 'cli' | 'mcp' | 'none';
  readonly verb: 'inspect' | 'read' | 'search';
}

/** An envelope as the pipelines build it: the refresh fields default to a no-refresh receipt. */
export type RepoSearchEnvelopeInput = Omit<RepoSearchEnvelope, 'reliability'> & {
  readonly reliability: Omit<RepoSearchReliability, 'fallbackReason' | 'refreshed'> &
    Partial<Pick<RepoSearchReliability, 'fallbackReason' | 'refreshed'>>;
};

export interface RepoSearchProject {
  readonly branch: string | null;
  readonly name: string;
  readonly rootPath: string | null;
}

export interface RepoSearchReadRequest {
  readonly allowedRoots: readonly string[];
  readonly executor: CommandExecutor;
  readonly freshness?: FreshnessDependencies;
  readonly headReader?: BinaryHeadReader;
  readonly probe?: SearchAttempt;
  readonly queries: readonly string[];
  readonly readFile: (path: string) => Promise<string | Buffer>;
  readonly root: string;
  readonly target: string;
  readonly transport: RepoSearchTransport | null;
}

export type RepoSearchReadTargetShape = 'file' | 'pid' | 'process' | 'symbol' | 'url';

export interface RepoSearchReliability {
  readonly backend: string | null;
  readonly caveats: readonly string[];
  /** Why the call answered without a completed index job, or null when none was needed or it finished. */
  readonly fallbackReason: FallbackReason | null;
  readonly indexedAt: string | null;
  readonly note: string;
  /** True only when an index job (refresh or first index) finished during this call. */
  readonly refreshed: boolean;
  /** Path of the OS-temp spill file carrying the full untruncated fallback output. */
  readonly spillFile?: string | null;
}

/** One located answer item inside the unified response contract. */
export interface RepoSearchResult {
  readonly detail: string | null;
  readonly kind: 'binary' | 'connection' | 'file' | 'location' | 'section' | 'symbol' | 'text';
  readonly location: string | null;
  readonly name: string | null;
  /** The staged-fallback slot keyword that produced this result (token slots only). */
  readonly slot?: string | null;
}

const attemptDetailCap = 20_000;
const compactDetailChars = 160;
const connectionLineChars = 160;
const fileFragmentCapLines = 200;
/** The result count of one default answer, and the backend limit of the search calls. */
export const searchLimit = 8;

export const backendCall = (
  tool: string,
  args: Readonly<Record<string, boolean | number | string>>,
  timeoutMs?: number,
): RepoSearchBackendCall => ({
  args,
  ...(timeoutMs ? { timeoutMs } : {}),
  tool,
});

/** Candidate file paths for the binary content gate, from literal and filename output. */
const binaryGateCandidates = (output: string): readonly string[] => {
  const paths = output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const literal = /^(.+?):\d+(?::|$)/u.exec(line);
      if (literal?.[1]?.startsWith('/')) {
        return [literal[1]];
      }
      return line.startsWith('/') && !line.includes(':') ? [line] : [];
    });
  return [...new Set(paths)].slice(0, 20);
};

const canonicalPath = (path: string): string => path.replace(/\/+$/u, '');

export const assertAllowedRepoSearchRoot = (
  requestedRoot: string,
  allowedRoots: readonly string[],
): void => {
  if (!allowedRoots.map(canonicalPath).includes(canonicalPath(requestedRoot))) {
    throw new Error(`repo-search root is not allowed: ${requestedRoot}`);
  }
};

export const capDetail = (text: string): string =>
  text.length > attemptDetailCap
    ? `${text.slice(0, attemptDetailCap)}\n...truncated ${text.length - attemptDetailCap} chars`
    : text;

const binaryEnvelopeParts = (
  target: string,
  routed: {
    readonly attempts: readonly SearchAttempt[];
    readonly found: boolean;
    readonly output: string;
  },
): Pick<RepoSearchEnvelope, 'attempts' | 'results' | 'source'> => ({
  attempts: routed.attempts,
  results: routed.found
    ? [{ detail: capDetail(routed.output), kind: 'binary', location: target, name: target }]
    : [],
  source: 'binary',
});

export const callAttempt = async (
  transport: RepoSearchTransport,
  call: RepoSearchBackendCall,
  strategy: string,
): Promise<{ readonly attempt: SearchAttempt; readonly result: RepoSearchBackendResult }> => {
  try {
    const result = await transport.call(call);
    return {
      attempt: {
        command: `${transport.kind}:${call.tool}`,
        detail: capDetail(
          result.isError
            ? (result.error ?? 'backend error')
            : capDetail(result.text) || 'backend answered',
        ),
        status: result.isError ? 'error' : 'found',
        strategy,
      },
      result,
    };
  } catch (error) {
    return {
      attempt: {
        command: `${transport.kind}:${call.tool}`,
        detail: errorMessage(error),
        status: 'error',
        strategy,
      },
      result: { error: 'backend call failed', isError: true, text: '' },
    };
  }
};

const compactExitDetail = (detail: string): string => {
  const exitMatch = /^\s*Exit code (\d+)\.\s*$/u.exec(detail);
  if (exitMatch) {
    return `EXIT:${exitMatch[1] ?? ''}`;
  }
  return detail.replace(/\s+/gu, ' ').trim().slice(0, 120);
};

/** One result in default form: no slot tag, and a single detail line except for connections. */
const compactResult = (result: RepoSearchResult): RepoSearchResult => {
  const { slot: _slot, ...rest } = result;
  return {
    ...rest,
    detail:
      result.detail === null || result.kind === 'connection'
        ? result.detail
        : (result.detail.split('\n')[0] ?? '').trim().slice(0, compactDetailChars),
  };
};

/**
 * Condenses a search envelope for the default output: attempts become strategy codes with
 * compact status strings, and the results become at most eight compact entries with a caveat
 * naming the omitted count. The strategy-to-command lookup lives in the repo-search SKILL.md,
 * and `--verbose` restores the full envelope. Read and inspect envelopes keep their results.
 */
export const condenseRepoSearchEnvelope = (
  envelope: RepoSearchEnvelope,
): RepoSearchCondensedEnvelope => {
  const searching = envelope.verb === 'search';
  const kept = searching ? envelope.results.slice(0, searchLimit) : envelope.results;
  const omitted = envelope.results.length - kept.length;
  return {
    ...envelope,
    attempts: envelope.attempts.map((attempt): CondensedSearchAttempt => {
      if (attempt.status === 'found') {
        return { status: 'found', strategy: attempt.strategy };
      }
      const compact = compactExitDetail(attempt.detail);
      return {
        status: compact ? `${attempt.status} (${compact})` : attempt.status,
        strategy: attempt.strategy,
      };
    }),
    reliability:
      omitted > 0
        ? {
            ...envelope.reliability,
            caveats: [
              ...envelope.reliability.caveats,
              `${omitted} more results omitted; rerun with --verbose for all.`,
            ],
          }
        : envelope.reliability,
    results: searching ? kept.map(compactResult) : kept,
  };
};

const connectStage = async (
  transport: RepoSearchTransport,
  project: string,
  query: string,
  rows: readonly ParsedRow[],
): Promise<{
  readonly attempts: readonly SearchAttempt[];
  readonly results: readonly RepoSearchResult[];
}> => {
  const tokens = query
    .toLowerCase()
    .split(/\s+/u)
    .filter((token) => token.length >= 3);
  const named = (qualifiedName: string): boolean =>
    tokens.some((token) =>
      qualifiedName
        .slice(qualifiedName.lastIndexOf('.') + 1)
        .toLowerCase()
        .includes(token),
    );
  const qualifiedNames = [
    ...new Set(rows.filter((row) => row.label !== 'Section').map((row) => row.qn)),
  ]
    .filter(named)
    .slice(0, 2);
  if (tokens.length < 2 || qualifiedNames.length < 2) {
    return { attempts: [], results: [] };
  }
  const attempts: SearchAttempt[] = [];
  const details: string[] = [];
  for (const qualifiedName of qualifiedNames) {
    for (const direction of ['inbound', 'outbound'] as const) {
      const traced = await callAttempt(
        transport,
        backendCall('trace_path', {
          depth: 1,
          direction,
          function_name: qualifiedName,
          mode: 'calls',
          project,
        }),
        `connect:${direction}`,
      );
      attempts.push(traced.attempt);
      const line = traced.result.text.replace(/\s+/gu, ' ').trim();
      if (!traced.result.isError && line) {
        details.push(`${qualifiedName} ${direction}: ${line}`.slice(0, connectionLineChars));
      }
    }
  }
  if (details.length === 0) {
    return { attempts, results: [] };
  }
  return {
    attempts,
    results: [
      {
        detail: details.join('\n'),
        kind: 'connection',
        location: null,
        name: qualifiedNames.join(' <-> '),
      },
    ],
  };
};

const containsPath = (parent: string, child: string): boolean =>
  child === parent || child.startsWith(`${parent}/`);

const defaultSpillWrite = (path: string, content: string): Promise<void> =>
  Bun.write(path, content).then(() => undefined);

const filenameResults = (output: string): readonly RepoSearchResult[] =>
  output
    .split('\n')
    .filter((line) => line.startsWith('/') && !line.includes(':'))
    .slice(0, 20)
    .map((path) => ({ detail: null, kind: 'file' as const, location: path, name: path }));

const freshnessDependencies = (executor: CommandExecutor): FreshnessDependencies => ({
  executor,
  now: Date.now,
  sleep: Bun.sleep,
  statMtimeMs: async (path) => {
    try {
      return (await stat(path)).mtimeMs;
    } catch {
      return null;
    }
  },
});

const literalLineResults = (output: string): readonly RepoSearchResult[] =>
  output
    .split('\n')
    .flatMap((line) => {
      const match = /^(\/.+?):(\d+):(.*)$/u.exec(line);
      return match
        ? [
            {
              detail: match[3] ?? '',
              kind: 'location' as const,
              location: `${match[1]}:${match[2]}`,
              name: null,
            },
          ]
        : [];
    })
    .slice(0, 20);

/** Applies the per-slot result and detail budgets and tags each result with its slot. */
const budgetedFallbackResults = (
  receipt: SearchFallbackReceipt,
): { readonly results: readonly RepoSearchResult[]; readonly truncated: boolean } => {
  if (receipt.slots.length > 0) {
    const perSlot = receipt.slots.map((slot) => {
      const parsed = literalLineResults(slot.output);
      const truncated =
        parsed.length > resultsPerSlot
        || parsed.some((result) => (result.detail?.length ?? 0) > detailMaxChars);
      return {
        results: parsed.slice(0, resultsPerSlot).map((result) => ({
          ...result,
          detail: result.detail === null ? null : result.detail.slice(0, detailMaxChars),
          slot: slot.keyword,
        })),
        truncated,
      };
    });
    return {
      results: perSlot.flatMap((slot) => slot.results),
      truncated: perSlot.some((slot) => slot.truncated),
    };
  }
  const filename = filenameResults(receipt.output);
  return {
    results: filename.slice(0, resultsPerSlot),
    truncated: filename.length > resultsPerSlot,
  };
};

const parsedRow = (tokens: readonly string[], ranked: boolean): ParsedRow | undefined =>
  tokens.length >= 4
    ? {
        file: tokens[2] ?? '',
        label: tokens[1] ?? '',
        lines: tokens[3] ?? '',
        qn: tokens[0] ?? '',
        rank: ranked ? (tokens[4] ?? '') : '',
      }
    : undefined;

/** Parses the backend `index_status` key-value report. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the status parser keeps the indent, key, and value transitions explicit.
export const parseIndexStatus = (text: string): ParsedIndexStatus => {
  const values = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (!line.startsWith(' ') && !line.startsWith('\t')) {
      const match = /^([a-z_]+):\s*(.*)$/u.exec(line.trim());
      if (match) {
        values.set(match[1] ?? '', match[2] ?? '');
      }
    }
  }
  return {
    indexedAt: values.get('indexed_at') ?? null,
    ready: values.get('status') === 'ready',
    rootPath: values.get('root_path') ?? null,
  };
};

/** The deterministic read-target classifier: url, pid, file, dotted symbol, process name. */
export const readTargetShape = (target: string): RepoSearchReadTargetShape => {
  if (target.startsWith('http://') || target.startsWith('https://')) {
    return 'url';
  }
  if (/^\d+$/u.test(target)) {
    return 'pid';
  }
  if (target.startsWith('/')) {
    return 'file';
  }
  return target.includes('.') ? 'symbol' : 'process';
};

/** The entry budget of one directory listing; the full tree is never assumed. */
export const directoryEntryLimit = 200;

const redactAttempt = (attempt: SearchAttempt): SearchAttempt => ({
  ...attempt,
  command: redactBackendStorePaths(attempt.command),
  detail: redactBackendStorePaths(attempt.detail),
});

const redactResult = (result: RepoSearchResult): RepoSearchResult => ({
  ...result,
  detail: result.detail === null ? null : redactBackendStorePaths(result.detail),
  location: result.location === null ? null : redactBackendStorePaths(result.location),
  name: result.name === null ? null : redactBackendStorePaths(result.name),
});

/** Applies backend-store redaction to every text field of the unified response contract. */
export const redactEnvelope = (envelope: RepoSearchEnvelopeInput): RepoSearchEnvelope => ({
  ...envelope,
  attempts: envelope.attempts.map(redactAttempt),
  reliability: {
    fallbackReason: null,
    refreshed: false,
    ...envelope.reliability,
    caveats: envelope.reliability.caveats.map(redactBackendStorePaths),
    note: redactBackendStorePaths(envelope.reliability.note),
  },
  results: envelope.results.map(redactResult),
});

/**
 * Resolves only an explicit repo-search root mapping. A shared parent directory is not
 * evidence that a child repository belongs to a parent index.
 */
export const repoSearchProjectForRoot = (
  projectRoot: string,
  projects: readonly RepoSearchProject[],
): string => {
  const requestedRoot = canonicalPath(projectRoot);
  const candidates = projects
    .flatMap((project) =>
      (project.rootPath ?? '')
        .split('\n')
        .filter((root) => root && containsPath(canonicalPath(root), requestedRoot))
        .map((root) => ({ name: project.name, root: canonicalPath(root) })),
    )
    .sort((left, right) => right.root.length - left.root.length);
  const best = candidates[0];
  if (!best) {
    throw new Error(
      `No repo-search project has an explicit indexed root for ${requestedRoot}. Index the intended project first; do not guess from parent directories or project names.`,
    );
  }
  if (
    candidates.some(
      (candidate) => candidate.root.length === best.root.length && candidate.name !== best.name,
    )
  ) {
    throw new Error(
      `Multiple repo-search projects match ${requestedRoot} at the same root depth. Resolve the duplicate index mapping before starting active lifecycle.`,
    );
  }
  return best.name;
};

const sectionRows = (text: string, section: 'projects' | 'results'): readonly string[] => {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.trim().startsWith(`${section}: `));
  if (start < 0) {
    return [];
  }
  const rows: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || /^[a-z_]+: /u.test(trimmed)) {
      break;
    }
    if (line.startsWith('  ')) {
      rows.push(trimmed);
    }
  }
  return rows;
};

export const skippedAttempt = (strategy: string, detail: string): SearchAttempt => ({
  command: strategy,
  detail,
  status: 'skipped',
  strategy,
});

/**
 * The deterministic OS-temp spill path for one root and query; reusing the same path keeps
 * repeat invocations on one spill file instead of accumulating unique temp files.
 */
export const stagedSpillPath = (root: string, query: string): string =>
  `${tmpdir()}/repo-search-spill-${createHash('sha256')
    .update(`${root}\n${query}`)
    .digest('hex')
    .slice(0, 16)}.txt`;

const localFallback = async (
  executor: CommandExecutor,
  query: string,
  root: string,
  gateRunner: typeof runBinaryGate,
  options: {
    readonly raw?: boolean;
    readonly spillWrite?: (path: string, content: string) => Promise<void>;
  },
): Promise<{
  readonly attempts: readonly SearchAttempt[];
  readonly caveats: readonly string[];
  readonly gateAttempts: readonly SearchAttempt[];
  readonly gateFound: boolean;
  readonly gateOutput: string;
  readonly results: readonly RepoSearchResult[];
  readonly spillFile: string | null;
}> => {
  const fallback = await rankedRgSearch(executor, root, query, { raw: options.raw === true });
  const { results, truncated } = budgetedFallbackResults(fallback);
  let spillFile: string | null = null;
  const caveats: string[] = [];
  if (truncated) {
    spillFile = stagedSpillPath(root, query);
    try {
      await (options.spillWrite ?? defaultSpillWrite)(spillFile, fallback.output);
    } catch (error) {
      spillFile = null;
      caveats.push(
        `Full staged-fallback output could not be spilled (${errorMessage(
          error,
        )}); the envelope keeps only the budgeted results.`,
      );
    }
  }
  const gate = await gateRunner(executor, {
    candidates: binaryGateCandidates(fallback.output),
    query,
  });
  return {
    attempts: fallback.attempts,
    caveats,
    gateAttempts: gate.attempts,
    gateFound: gate.found,
    gateOutput: gate.output,
    results,
    spillFile,
  };
};

const statSafe = async (
  path: string,
): Promise<{ isDirectory: boolean; mtimeMs: number; size: number } | null> => {
  try {
    const stats = await stat(path);
    return { isDirectory: stats.isDirectory(), mtimeMs: stats.mtimeMs, size: stats.size };
  } catch {
    return null;
  }
};

/**
 * Enumerates one directory through the wrapper. `search` answers ranked symbols and never a
 * listing, so `read` on an exact directory path is the only sanctioned enumeration route; it
 * reports which entries exist instead of leaving the caller to glob the tree.
 */
const directoryListingOf = async (directoryPath: string): Promise<DirectoryListing> => {
  const entries = await readdir(directoryPath, { withFileTypes: true });
  const caveats: string[] = [];
  const listed = entries
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right, 'en'))
    .slice(0, directoryEntryLimit);
  if (entries.length > listed.length) {
    caveats.push(
      `Directory listing truncated to ${directoryEntryLimit} of ${entries.length} entries.`,
    );
  }
  const results = await Promise.all(
    listed.map(async (name) => {
      const entryPath = `${directoryPath.replace(/\/+$/u, '')}/${name}`;
      const stats = await statSafe(entryPath);
      return {
        detail: stats
          ? `${stats.isDirectory ? 'directory' : 'file'} ${stats.size} bytes, modified ${new Date(
              stats.mtimeMs,
            ).toISOString()}`
          : 'entry metadata unavailable',
        kind: 'file' as const,
        location: entryPath,
        name,
      };
    }),
  );
  return { caveats, results };
};

const symbolResult = (row: ParsedRow): RepoSearchResult => ({
  detail: row.rank ? `${row.label} rank ${row.rank}` : row.label,
  kind: row.label === 'Section' ? 'section' : 'symbol',
  location: `${row.file}:${row.lines}`,
  name: row.qn,
});

/**
 * The bounded fragment plus its position in the file, so a read receipt can state which lines of
 * how many it returned: a caller verifying a working-tree edit reads the range and the total.
 */
const textFragmentResult = async (
  readFile: (path: string) => Promise<string | Buffer>,
  path: string,
  range?: RegExpExecArray | null,
): Promise<{
  readonly from: number;
  readonly result: RepoSearchResult;
  readonly to: number;
  readonly total: number;
}> => {
  const start = range ? Number(range[1]) : 1;
  const end = range?.[2] ? Number(range[2]) : start + fileFragmentCapLines - 1;
  const content = String(await readFile(path));
  const lines = content.split('\n');
  const from = Math.max(1, start);
  const to = Math.min(lines.length, Math.max(from, end));
  const fragment = lines
    .slice(from - 1, to)
    .map((line, offset) => `${from + offset}|${line}`)
    .join('\n');
  return {
    from,
    result: {
      detail: capDetail(fragment),
      kind: 'text',
      location: `${path}:${from}-${to}`,
      name: path,
    },
    to,
    total: lines.length,
  };
};

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the tokenizer keeps the quote, space, and tail transitions explicit.
export const tokenizeBackendRow = (line: string): readonly string[] => {
  const tokens: string[] = [];
  let current = '';
  let quoted = false;
  for (const character of line.trim()) {
    if (character === '"') {
      quoted = !quoted;
    } else if (character === ' ' && !quoted) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += character;
    }
  }
  if (current) {
    tokens.push(current);
  }
  return tokens;
};

/** Parses the backend `list_projects` table. */
export const parseListProjects = (text: string): readonly RepoSearchProject[] =>
  sectionRows(text, 'projects')
    .map(tokenizeBackendRow)
    .flatMap((tokens) => {
      const name = tokens[0];
      if (!name) {
        return [];
      }
      return [{ branch: tokens[2] ?? null, name, rootPath: tokens[1] ?? null }];
    });

const loadIndexState = async (
  transport: RepoSearchTransport,
  root: string,
): Promise<IndexState> => {
  const attempts: SearchAttempt[] = [];
  const listed = await callAttempt(transport, backendCall('list_projects', {}), 'resolve-index');
  attempts.push(listed.attempt);
  const empty = { indexedAt: null, usable: false };
  if (listed.attempt.status === 'error') {
    return {
      ...empty,
      attempts,
      caveats: ['Backend project list unavailable; answered from the local staged fallback.'],
      index: null,
      listFailed: true,
    };
  }
  let index: string;
  try {
    index = repoSearchProjectForRoot(root, parseListProjects(listed.result.text));
  } catch (error) {
    attempts.push(skippedAttempt('resolve-index', errorMessage(error)));
    return {
      ...empty,
      attempts,
      caveats: ['No matching project index; answered from the local staged fallback.'],
      index: null,
      listFailed: false,
    };
  }
  const status = await callAttempt(
    transport,
    backendCall('index_status', { project: index }),
    'index-status',
  );
  attempts.push(status.attempt);
  const parsed = parseIndexStatus(status.result.text);
  const usable = status.attempt.status !== 'error' && parsed.ready;
  return {
    attempts,
    caveats: usable ? [] : ['Index not ready; answered from the local staged fallback.'],
    index,
    indexedAt: usable ? parsed.indexedAt : null,
    listFailed: false,
    usable,
  };
};

/** Parses the backend `search_code` result table. */
export const parseSearchCode = (text: string): ParsedSearchCode => ({
  hasMore: /^has_more:\s*true$/mu.test(text),
  rows: sectionRows(text, 'results')
    .map(tokenizeBackendRow)
    .flatMap((tokens) => {
      const row = parsedRow(tokens, false);
      return row ? [row] : [];
    }),
});

/** Parses the backend `search_graph` result table. */
export const parseSearchGraph = (text: string): ParsedSearchGraph => ({
  hasMore: /^has_more:\s*true$/mu.test(text),
  rows: sectionRows(text, 'results')
    .map(tokenizeBackendRow)
    .flatMap((tokens) => {
      const row = parsedRow(tokens, true);
      return row ? [row] : [];
    }),
});

export const resolveRepoSearchIndex = async (
  transport: RepoSearchTransport,
  root: string,
): Promise<{ readonly attempt: SearchAttempt; readonly index: string | null }> => {
  const listed = await callAttempt(transport, backendCall('list_projects', {}), 'resolve-index');
  try {
    return {
      attempt: listed.attempt,
      index: repoSearchProjectForRoot(root, parseListProjects(listed.result.text)),
    };
  } catch (error) {
    return {
      attempt: {
        ...listed.attempt,
        detail: errorMessage(error),
        status: 'error',
      },
      index: null,
    };
  }
};

export const transportKind = (
  transport: RepoSearchTransport | null,
): RepoSearchEnvelope['transport'] => transport?.kind ?? 'none';

/**
 * The deterministic search pipeline: use full code search for single-token queries,
 * graph discovery for multi-token queries, and the staged local fallback when indexed
 * discovery finds nothing.
 */
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: the pipeline receipt assembly is one deterministic stage list.
export const repoSearchDiscover = async (
  request: RepoSearchDiscoverRequest,
  gateRunner: typeof runBinaryGate = runBinaryGate,
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the ordered pipeline keeps every indexed, connection, fallback, and gate transition explicit.
): Promise<RepoSearchEnvelope> => {
  assertAllowedRepoSearchRoot(request.root, request.allowedRoots);
  const query = request.query.trim();
  if (!query) {
    throw new Error('Search query is required.');
  }
  const privateKbLocal = request.discoveryMode === 'private-kb-local';
  const attempts: SearchAttempt[] = privateKbLocal || !request.probe ? [] : [request.probe];
  const caveats: string[] = [];
  let fallbackReason: FallbackReason | null = null;
  let index: string | null = null;
  let indexedAt: string | null = null;
  let indexUsable = false;
  let refreshed = false;
  let results: RepoSearchResult[] = [];
  let source: RepoSearchEnvelope['source'] = 'none';
  let spillFile: string | null = null;
  if (privateKbLocal) {
    attempts.push(
      skippedAttempt(
        'resolve-index',
        'Skipped: private KB local-only mode searches the configured KB root directly.',
      ),
    );
  } else if (request.transport) {
    let state = await loadIndexState(request.transport, request.root);
    attempts.push(...state.attempts);
    if (!state.listFailed && (state.index === null || state.usable)) {
      const refresh = await ensureFreshIndex({
        dependencies: request.freshness ?? freshnessDependencies(request.executor),
        index: state.index,
        indexedAt: state.indexedAt,
        root: request.root,
        transport: request.transport,
      });
      attempts.push(...refresh.attempts);
      refreshed = refresh.refreshed;
      fallbackReason = refresh.fallbackReason;
      if (refresh.refreshed) {
        state = await loadIndexState(request.transport, request.root);
        attempts.push(...state.attempts);
      } else {
        caveats.push(...refresh.caveats);
      }
    }
    caveats.push(...state.caveats);
    index = state.index;
    indexedAt = state.indexedAt;
    indexUsable = state.usable;
  } else {
    caveats.push('No backend transport answered; answered from the local staged fallback.');
  }
  if (indexUsable && request.transport && index) {
    const graph = await callAttempt(
      request.transport,
      backendCall('search_graph', { limit: searchLimit, project: index, query }),
      'search-graph',
    );
    attempts.push(graph.attempt);
    const graphParsed =
      graph.attempt.status === 'error' ? undefined : parseSearchGraph(graph.result.text);
    if (graphParsed && graphParsed.rows.length > 0) {
      source = 'graph';
      if (graphParsed.hasMore) {
        caveats.push('Graph results truncated by the search limit.');
      }
      caveats.push('The indexed snapshot may differ from the working tree.');
      attempts.push(skippedAttempt('search-code', 'Skipped because search-graph found a match.'));
      const connected = await connectStage(request.transport, index, query, graphParsed.rows);
      attempts.push(...connected.attempts);
      results = [
        ...graphParsed.rows.slice(0, searchLimit - connected.results.length).map(symbolResult),
        ...connected.results,
      ];
    } else {
      const code = await callAttempt(
        request.transport,
        backendCall('search_code', {
          limit: searchLimit,
          mode: 'compact',
          pattern: query,
          project: index,
        }),
        'search-code',
      );
      attempts.push(code.attempt);
      const codeParsed =
        code.attempt.status === 'error' ? undefined : parseSearchCode(code.result.text);
      if (graph.attempt.status === 'error' && code.attempt.status === 'error') {
        caveats.push('Indexed discovery errored; answered from the local staged fallback.');
      }
      if (codeParsed && codeParsed.rows.length > 0) {
        source = 'code';
        results = codeParsed.rows.map(symbolResult);
        if (codeParsed.hasMore) {
          caveats.push('Code results truncated by the search limit.');
        }
        caveats.push('The indexed snapshot may differ from the working tree.');
      }
    }
  }
  if (results.length > 0) {
    attempts.push(
      ...skippedRgAttempts(request.root, query, 'Skipped because indexed search found a match.'),
    );
  } else {
    const fallback = await localFallback(request.executor, query, request.root, gateRunner, {
      raw: request.raw,
      spillWrite: request.spillWrite,
    });
    attempts.push(...fallback.attempts, ...fallback.gateAttempts);
    caveats.push(...fallback.caveats);
    if (fallback.gateFound) {
      source = 'binary';
      results = [
        { detail: capDetail(fallback.gateOutput), kind: 'binary', location: null, name: null },
        ...fallback.results,
      ];
    } else if (fallback.results.length > 0) {
      source = 'fallback';
      results = [...fallback.results];
    }
    spillFile = fallback.spillFile;
  }
  const found = results.length > 0;
  const next: string[] = results.some((result) => result.kind === 'symbol')
    ? ['read <approved-root> <qualified-name> for one snippet']
    : [];
  if (!found && !request.transport && !privateKbLocal) {
    next.push('Restore the backend transport for indexed discovery.');
  }
  return redactEnvelope({
    attempts,
    found,
    next,
    ok: true,
    query: { index, input: [query], root: request.root },
    reliability: {
      backend:
        request.transport && !privateKbLocal
          ? `codebase-memory-mcp via ${request.transport.kind}`
          : null,
      caveats,
      fallbackReason,
      indexedAt,
      note: privateKbLocal
        ? 'Private KB local-only search.'
        : `${indexUsable ? `Index ${index} ready.` : 'No usable project index for this run.'}${
            request.indexHint ? ` (requested index: ${request.indexHint})` : ''
          }`,
      refreshed,
      ...(spillFile === null ? {} : { spillFile }),
    },
    results,
    source,
    status: found ? 'found' : 'empty',
    transport: privateKbLocal ? 'none' : transportKind(request.transport),
    verb: 'search',
  });
};

/**
 * The read pipeline: classifies the target deterministically, routes explicit URL, PID,
 * process, and binary file targets through the binary router, reads text file fragments
 * directly, and resolves dotted symbols through the ready-index discipline.
 */
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: the read keeps every classification and ready-index branch in one receipt.
export const repoSearchRead = async (
  request: RepoSearchReadRequest,
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the target dispatch keeps every shape, index, and retry boundary explicit.
): Promise<RepoSearchEnvelope> => {
  assertAllowedRepoSearchRoot(request.root, request.allowedRoots);
  const headReader = request.headReader ?? defaultBinaryHeadReader;
  const target = request.target.trim();
  if (!target) {
    throw new Error('Read target is required.');
  }
  const shape = readTargetShape(target);
  const attempts: SearchAttempt[] = request.probe ? [request.probe] : [];
  if (shape === 'url' || shape === 'pid' || shape === 'process') {
    const routed = await runExplicitBinaryTarget(request.executor, {
      queries: request.queries,
      root: request.root,
      target,
    });
    const parts = binaryEnvelopeParts(target, routed);
    return redactEnvelope({
      attempts: [...attempts, ...parts.attempts],
      found: routed.found,
      next: [],
      ok: true,
      query: { index: null, input: [target, ...request.queries], root: request.root },
      reliability: {
        backend: 'binary router',
        caveats: [],
        indexedAt: null,
        note: `Explicit ${shape} target routed through the binary router.`,
      },
      results: parts.results,
      source: 'binary',
      status: routed.found ? 'found' : 'empty',
      transport: transportKind(request.transport),
      verb: 'read',
    });
  }
  if (shape === 'file') {
    const fileRoot = request.root.replace(/\/+$/u, '');
    if (!containsPath(fileRoot, target.replace(/\/+$/u, ''))) {
      throw new Error(`Read target is outside the approved root: ${target}`);
    }
    const range = /:(\d+)(?:-(\d+))?$/u.exec(target);
    const filePath = range ? target.slice(0, range.index) : target;
    const directory = await statSafe(filePath);
    if (directory?.isDirectory === true) {
      const listing = await directoryListingOf(filePath);
      const listed = listing.results.length > 0;
      return redactEnvelope({
        attempts: [
          ...attempts,
          {
            command: `readdir ${filePath}`,
            detail: `Directory listing of ${listing.results.length} entries from the working tree.`,
            status: listed ? 'found' : 'not-found',
            strategy: 'read:directory',
          },
        ],
        found: listed,
        next: [],
        ok: true,
        query: { index: null, input: [target, ...request.queries], root: request.root },
        reliability: {
          backend: null,
          caveats: listing.caveats,
          indexedAt: null,
          note: 'Directory enumeration from the working tree; search never answers a listing.',
        },
        results: listing.results,
        source: 'file',
        status: listed ? 'found' : 'empty',
        transport: transportKind(request.transport),
        verb: 'read',
      });
    }
    const head = await headReader(filePath, 4096);
    if (head && !isBinaryContent(head)) {
      const fragment = await textFragmentResult(request.readFile, filePath, range);
      return redactEnvelope({
        attempts: [
          ...attempts,
          {
            command: `read ${fragment.result.location}`,
            detail:
              `Bounded text fragment read from the working tree `
              + `(${fragment.from}-${fragment.to} of ${fragment.total} lines).`,
            status: 'found',
            strategy: 'read:file',
          },
        ],
        found: true,
        next: [],
        ok: true,
        query: { index: null, input: [target], root: request.root },
        reliability: {
          backend: null,
          caveats: [],
          indexedAt: null,
          note: 'Direct bounded text read from the working tree.',
        },
        results: [fragment.result],
        source: 'file',
        status: 'found',
        transport: transportKind(request.transport),
        verb: 'read',
      });
    }
    const routed = await runExplicitBinaryTarget(request.executor, {
      headReader,
      queries: request.queries,
      root: request.root,
      target: filePath,
    });
    const parts = binaryEnvelopeParts(target, routed);
    return redactEnvelope({
      attempts: [...attempts, ...parts.attempts],
      found: routed.found,
      next: [],
      ok: true,
      query: { index: null, input: [target, ...request.queries], root: request.root },
      reliability: {
        backend: 'binary router',
        caveats: routed.found ? [] : ['No routed stage answered the target.'],
        indexedAt: null,
        note: 'Binary or bundle-shaped file target routed through the binary router.',
      },
      results: parts.results,
      source: 'binary',
      status: routed.found ? 'found' : 'empty',
      transport: transportKind(request.transport),
      verb: 'read',
    });
  }
  if (!request.transport) {
    return redactEnvelope({
      attempts: [
        ...attempts,
        skippedAttempt('read:symbol', 'A symbol read requires a backend transport.'),
      ],
      found: false,
      next: ['Restore the backend transport, then retry the symbol read.'],
      ok: false,
      query: { index: null, input: [target], root: request.root },
      reliability: {
        backend: null,
        caveats: ['No backend transport answered.'],
        indexedAt: null,
        note: 'Symbol reads need the backend transport.',
      },
      results: [],
      source: 'none',
      status: 'error',
      transport: 'none',
      verb: 'read',
    });
  }
  const listed = await callAttempt(
    request.transport,
    backendCall('list_projects', {}),
    'resolve-index',
  );
  attempts.push(listed.attempt);
  if (listed.attempt.status === 'error') {
    return redactEnvelope({
      attempts,
      found: false,
      next: [],
      ok: false,
      query: { index: null, input: [target], root: request.root },
      reliability: {
        backend: `codebase-memory-mcp via ${request.transport.kind}`,
        caveats: ['Backend project list unavailable.'],
        indexedAt: null,
        note: 'The symbol read could not resolve a project index.',
      },
      results: [],
      source: 'none',
      status: 'error',
      transport: transportKind(request.transport),
      verb: 'read',
    });
  }
  let index: string;
  try {
    index = repoSearchProjectForRoot(request.root, parseListProjects(listed.result.text));
  } catch (error) {
    return redactEnvelope({
      attempts: [...attempts, skippedAttempt('resolve-index', errorMessage(error))],
      found: false,
      next: [`search <approved-root> ${target} to locate the symbol first.`],
      ok: false,
      query: { index: null, input: [target], root: request.root },
      reliability: {
        backend: `codebase-memory-mcp via ${request.transport.kind}`,
        caveats: ['No matching project index for the symbol read.'],
        indexedAt: null,
        note: 'Index the intended project first.',
      },
      results: [],
      source: 'none',
      status: 'error',
      transport: transportKind(request.transport),
      verb: 'read',
    });
  }
  const status = await callAttempt(
    request.transport,
    backendCall('index_status', { project: index }),
    'index-status',
  );
  attempts.push(status.attempt);
  let statusText = status.result.text;
  const freshness = request.freshness ?? freshnessDependencies(request.executor);
  let refreshed = false;
  let fallbackReason: FallbackReason | null = null;
  const refreshCaveats: string[] = [];
  if (status.attempt.status === 'error' || !parseIndexStatus(statusText).ready) {
    const job = await runIndexJob(request.transport, request.root, freshness);
    attempts.push(...job.attempts);
    if (job.state !== 'succeeded') {
      return redactEnvelope({
        attempts,
        found: false,
        next: [],
        ok: false,
        query: { index, input: [target], root: request.root },
        reliability: {
          backend: `codebase-memory-mcp via ${request.transport.kind}`,
          caveats: [capDetail(job.detail)],
          fallbackReason: reasonFor(job, false),
          indexedAt: null,
          note: 'Indexing the project failed.',
          refreshed: false,
        },
        results: [],
        source: 'none',
        status: 'error',
        transport: transportKind(request.transport),
        verb: 'read',
      });
    }
    refreshed = true;
    const rechecked = await callAttempt(
      request.transport,
      backendCall('index_status', { project: index }),
      'index-status',
    );
    attempts.push(rechecked.attempt);
    statusText = rechecked.result.text;
    if (rechecked.attempt.status === 'error' || !parseIndexStatus(statusText).ready) {
      return redactEnvelope({
        attempts,
        found: false,
        next: [],
        ok: false,
        query: { index, input: [target], root: request.root },
        reliability: {
          backend: `codebase-memory-mcp via ${request.transport.kind}`,
          caveats: ['Index not ready after indexing and the readiness re-check.'],
          indexedAt: null,
          note: 'The project index is not ready for a symbol read.',
          refreshed,
        },
        results: [],
        source: 'none',
        status: 'error',
        transport: transportKind(request.transport),
        verb: 'read',
      });
    }
  } else {
    const refresh = await ensureFreshIndex({
      dependencies: freshness,
      index,
      indexedAt: parseIndexStatus(statusText).indexedAt,
      root: request.root,
      transport: request.transport,
    });
    attempts.push(...refresh.attempts);
    refreshed = refresh.refreshed;
    fallbackReason = refresh.fallbackReason;
    refreshCaveats.push(...refresh.caveats);
    if (refresh.refreshed) {
      const rechecked = await callAttempt(
        request.transport,
        backendCall('index_status', { project: index }),
        'index-status',
      );
      attempts.push(rechecked.attempt);
      if (rechecked.attempt.status !== 'error' && parseIndexStatus(rechecked.result.text).ready) {
        statusText = rechecked.result.text;
      }
    }
  }
  const snippet = await callAttempt(
    request.transport,
    backendCall('get_code_snippet', { project: index, qualified_name: target }),
    'read:symbol',
  );
  attempts.push(snippet.attempt);
  if (snippet.attempt.status === 'error' || snippet.result.isError) {
    return redactEnvelope({
      attempts,
      found: false,
      next: [`search <approved-root> ${target} to find the exact qualified name.`],
      ok: true,
      query: { index, input: [target], root: request.root },
      reliability: {
        backend: `codebase-memory-mcp via ${request.transport.kind}`,
        caveats: [capDetail(snippet.result.error ?? snippet.attempt.detail)],
        fallbackReason,
        indexedAt: parseIndexStatus(statusText).indexedAt,
        note: 'The backend returned no snippet for the qualified name.',
        refreshed,
      },
      results: [],
      source: 'none',
      status: 'empty',
      transport: transportKind(request.transport),
      verb: 'read',
    });
  }
  return redactEnvelope({
    attempts,
    found: true,
    next: [],
    ok: true,
    query: { index, input: [target], root: request.root },
    reliability: {
      backend: `codebase-memory-mcp via ${request.transport.kind}`,
      caveats: ['The indexed snapshot may differ from the working tree.', ...refreshCaveats],
      fallbackReason,
      indexedAt: parseIndexStatus(statusText).indexedAt,
      note: `Snippet read from index ${index}.`,
      refreshed,
    },
    results: [
      {
        detail: capDetail(snippet.result.text),
        kind: 'symbol',
        location: null,
        name: target,
      },
    ],
    source: 'symbol',
    status: 'found',
    transport: transportKind(request.transport),
    verb: 'read',
  });
};

/**
 * One readiness check, then every declared independent read concurrently. The inspect
 * route never indexes; use the read route for deliberate index-and-retry reads.
 */
