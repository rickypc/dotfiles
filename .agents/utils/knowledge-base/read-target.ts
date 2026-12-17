import { readdir, stat } from 'node:fs/promises';
import { errorMessage } from '../cli/errors.js';
import {
  type BinaryHeadReader,
  defaultBinaryHeadReader,
  isBinaryContent,
  runExplicitBinaryTarget,
} from './binary/router.js';
import {
  assertAllowedKnowledgeBaseRoot,
  backendCall,
  callAttempt,
  capDetail,
  containsPath,
  freshneshDependencies,
  type KnowledgeBaseEnvelope,
  type KnowledgeBaseReadRequest,
  type KnowledgeBaseResult,
  redactEnvelope,
  skippedAttempt,
  transportKind,
} from './envelope.js';
import { ensureFreshIndex, type FallbackReason, reasonFor, runIndexJob } from './freshness.js';
import type { SearchAttempt } from './search-fallback.js';
import {
  knowledgeBaseProjectForRoot,
  parseIndexStatus,
  parseListProjects,
} from './status-parser.js';
import type { KnowledgeBaseTransport } from './transport.js';

interface DirectoryListing {
  readonly caveats: readonly string[];
  readonly results: readonly KnowledgeBaseResult[];
}

export type KnowledgeBaseReadTargetShape = 'file' | 'pid' | 'process' | 'symbol' | 'url';

/** One symbol read past the ready-index discipline: the receipt state, or an error envelope. */
type SymbolIndexState =
  | { readonly envelope: KnowledgeBaseEnvelope; readonly kind: 'error' }
  | {
      readonly fallbackReason: FallbackReason | null;
      readonly kind: 'ready';
      readonly refreshCaveats: readonly string[];
      readonly refreshed: boolean;
      readonly statusText: string;
    };

/** The deterministic read-target classifier: url, pid, file, dotted symbol, process name. */
export const readTargetShape = (target: string): KnowledgeBaseReadTargetShape => {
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

const fileFragmentCapLines = 200;

const binaryEnvelopeParts = (
  target: string,
  routed: {
    readonly attempts: readonly SearchAttempt[];
    readonly found: boolean;
    readonly output: string;
  },
): Pick<KnowledgeBaseEnvelope, 'attempts' | 'results' | 'source'> => ({
  attempts: routed.attempts,
  results: routed.found
    ? [{ detail: capDetail(routed.output), kind: 'binary', location: target, name: target }]
    : [],
  source: 'binary',
});

/** Answers one binary or bundle-shaped file target through the binary router. */
const readBinaryFileEnvelope = async (
  request: KnowledgeBaseReadRequest,
  target: string,
  filePath: string,
  headReader: BinaryHeadReader,
  attempts: readonly SearchAttempt[],
): Promise<KnowledgeBaseEnvelope> => {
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
};

/** Routes one explicit URL, PID, or process target through the binary router. */
const readExplicitTargetEnvelope = async (
  request: KnowledgeBaseReadRequest,
  target: string,
  shape: KnowledgeBaseReadTargetShape,
  attempts: readonly SearchAttempt[],
): Promise<KnowledgeBaseEnvelope> => {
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
};

/** Indexes the project once and re-checks readiness; reports either failure as an error envelope. */
const readSymbolIndexAndRecheck = async (
  request: KnowledgeBaseReadRequest,
  transport: KnowledgeBaseTransport,
  target: string,
  index: string,
  attempts: SearchAttempt[],
): Promise<SymbolIndexState> => {
  const freshness = request.freshness ?? freshneshDependencies(request.executor);
  const job = await runIndexJob(transport, request.root, freshness);
  attempts.push(...job.attempts);
  if (job.state !== 'succeeded') {
    return {
      envelope: redactEnvelope({
        attempts,
        found: false,
        next: [],
        ok: false,
        query: { index, input: [target], root: request.root },
        reliability: {
          backend: `codebase-memory-mcp via ${transport.kind}`,
          caveats: [capDetail(job.detail)],
          fallbackReason: reasonFor(job, false),
          indexedAt: null,
          note: 'Indexing the project failed.',
          refreshed: false,
        },
        results: [],
        source: 'none',
        status: 'error',
        transport: transportKind(transport),
        verb: 'read',
      }),
      kind: 'error',
    };
  }
  const rechecked = await callAttempt(
    transport,
    backendCall('index_status', { project: index }),
    'index-status',
  );
  attempts.push(rechecked.attempt);
  const statusText = rechecked.result.text;
  if (rechecked.attempt.status === 'error' || !parseIndexStatus(statusText).ready) {
    return {
      envelope: redactEnvelope({
        attempts,
        found: false,
        next: [],
        ok: false,
        query: { index, input: [target], root: request.root },
        reliability: {
          backend: `codebase-memory-mcp via ${transport.kind}`,
          caveats: ['Index not ready after indexing and the readiness re-check.'],
          indexedAt: null,
          note: 'The project index is not ready for a symbol read.',
          refreshed: true,
        },
        results: [],
        source: 'none',
        status: 'error',
        transport: transportKind(transport),
        verb: 'read',
      }),
      kind: 'error',
    };
  }
  return { fallbackReason: null, kind: 'ready', refreshCaveats: [], refreshed: true, statusText };
};

/** Answers one symbol target when no project index matches the approved root. */
const readSymbolIndexFailureEnvelope = (
  request: KnowledgeBaseReadRequest,
  transport: KnowledgeBaseTransport,
  target: string,
  detail: string,
  attempts: readonly SearchAttempt[],
): KnowledgeBaseEnvelope =>
  redactEnvelope({
    attempts: [...attempts, skippedAttempt('resolve-index', detail)],
    found: false,
    next: [`search <approved-root> ${target} to locate the symbol first.`],
    ok: false,
    query: { index: null, input: [target], root: request.root },
    reliability: {
      backend: `codebase-memory-mcp via ${transport.kind}`,
      caveats: ['No matching project index for the symbol read.'],
      indexedAt: null,
      note: 'Index the intended project first.',
    },
    results: [],
    source: 'none',
    status: 'error',
    transport: transportKind(transport),
    verb: 'read',
  });

/** Answers one symbol target when the backend project list is unavailable. */
const readSymbolListFailureEnvelope = (
  request: KnowledgeBaseReadRequest,
  transport: KnowledgeBaseTransport,
  target: string,
  attempts: readonly SearchAttempt[],
): KnowledgeBaseEnvelope =>
  redactEnvelope({
    attempts,
    found: false,
    next: [],
    ok: false,
    query: { index: null, input: [target], root: request.root },
    reliability: {
      backend: `codebase-memory-mcp via ${transport.kind}`,
      caveats: ['Backend project list unavailable.'],
      indexedAt: null,
      note: 'The symbol read could not resolve a project index.',
    },
    results: [],
    source: 'none',
    status: 'error',
    transport: transportKind(transport),
    verb: 'read',
  });

/** Answers one symbol target when no backend transport is available. */
const readSymbolNoTransportEnvelope = (
  request: KnowledgeBaseReadRequest,
  target: string,
  attempts: readonly SearchAttempt[],
): KnowledgeBaseEnvelope =>
  redactEnvelope({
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

/** Refreshes a stale ready index once and reports the refreshed receipt and any caveats. */
const readSymbolRefreshState = async (
  request: KnowledgeBaseReadRequest,
  transport: KnowledgeBaseTransport,
  index: string,
  statusText: string,
  attempts: SearchAttempt[],
): Promise<SymbolIndexState> => {
  const freshness = request.freshness ?? freshneshDependencies(request.executor);
  const refresh = await ensureFreshIndex({
    dependencies: freshness,
    index,
    indexedAt: parseIndexStatus(statusText).indexedAt,
    root: request.root,
    transport,
  });
  attempts.push(...refresh.attempts);
  const refreshCaveats: string[] = [];
  refreshCaveats.push(...refresh.caveats);
  if (!refresh.refreshed) {
    return {
      fallbackReason: refresh.fallbackReason,
      kind: 'ready',
      refreshCaveats,
      refreshed: false,
      statusText,
    };
  }
  const rechecked = await callAttempt(
    transport,
    backendCall('index_status', { project: index }),
    'index-status',
  );
  attempts.push(rechecked.attempt);
  const ready =
    rechecked.attempt.status !== 'error' && parseIndexStatus(rechecked.result.text).ready;
  return {
    fallbackReason: refresh.fallbackReason,
    kind: 'ready',
    refreshCaveats,
    refreshed: true,
    statusText: ready ? rechecked.result.text : statusText,
  };
};

/** Resolves one dotted symbol through the ready-index discipline and the snippet call. */
const readSymbolEnvelope = async (
  request: KnowledgeBaseReadRequest,
  transport: KnowledgeBaseTransport,
  target: string,
  attempts: SearchAttempt[],
): Promise<KnowledgeBaseEnvelope> => {
  const listed = await callAttempt(transport, backendCall('list_projects', {}), 'resolve-index');
  attempts.push(listed.attempt);
  if (listed.attempt.status === 'error') {
    return readSymbolListFailureEnvelope(request, transport, target, attempts);
  }
  let index: string;
  try {
    index = knowledgeBaseProjectForRoot(request.root, parseListProjects(listed.result.text));
  } catch (error) {
    return readSymbolIndexFailureEnvelope(
      request,
      transport,
      target,
      errorMessage(error),
      attempts,
    );
  }
  const status = await callAttempt(
    transport,
    backendCall('index_status', { project: index }),
    'index-status',
  );
  attempts.push(status.attempt);
  const state =
    status.attempt.status === 'error' || !parseIndexStatus(status.result.text).ready
      ? await readSymbolIndexAndRecheck(request, transport, target, index, attempts)
      : await readSymbolRefreshState(request, transport, index, status.result.text, attempts);
  if (state.kind === 'error') {
    return state.envelope;
  }
  const snippet = await callAttempt(
    transport,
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
        backend: `codebase-memory-mcp via ${transport.kind}`,
        caveats: [capDetail(snippet.result.error ?? snippet.attempt.detail)],
        fallbackReason: state.fallbackReason,
        indexedAt: parseIndexStatus(state.statusText).indexedAt,
        note: 'The backend returned no snippet for the qualified name.',
        refreshed: state.refreshed,
      },
      results: [],
      source: 'none',
      status: 'empty',
      transport: transportKind(transport),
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
      backend: `codebase-memory-mcp via ${transport.kind}`,
      caveats: ['The indexed snapshot may differ from the working tree.', ...state.refreshCaveats],
      fallbackReason: state.fallbackReason,
      indexedAt: parseIndexStatus(state.statusText).indexedAt,
      note: `Snippet read from index ${index}.`,
      refreshed: state.refreshed,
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
    transport: transportKind(transport),
    verb: 'read',
  });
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

/** Answers one directory target with its bounded listing and entry metadata. */
const readDirectoryEnvelope = async (
  request: KnowledgeBaseReadRequest,
  target: string,
  filePath: string,
  attempts: readonly SearchAttempt[],
): Promise<KnowledgeBaseEnvelope> => {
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
};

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
  readonly result: KnowledgeBaseResult;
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

/** Answers one text file target with its bounded numbered fragment. */
const readTextFragmentEnvelope = async (
  request: KnowledgeBaseReadRequest,
  target: string,
  filePath: string,
  range: RegExpExecArray | null,
  attempts: readonly SearchAttempt[],
): Promise<KnowledgeBaseEnvelope> => {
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
};

/** Classifies and answers one file target: the directory, the text fragment, or the binary route. */
const readFileTargetEnvelope = async (
  request: KnowledgeBaseReadRequest,
  target: string,
  headReader: BinaryHeadReader,
  attempts: readonly SearchAttempt[],
): Promise<KnowledgeBaseEnvelope> => {
  const fileRoot = request.root.replace(/\/+$/u, '');
  if (!containsPath(fileRoot, target.replace(/\/+$/u, ''))) {
    throw new Error(`Read target is outside the approved root: ${target}`);
  }
  const range = /:(\d+)(?:-(\d+))?$/u.exec(target);
  const filePath = range ? target.slice(0, range.index) : target;
  const directory = await statSafe(filePath);
  if (directory?.isDirectory === true) {
    return await readDirectoryEnvelope(request, target, filePath, attempts);
  }
  const head = await headReader(filePath, 4096);
  if (head && !isBinaryContent(head)) {
    return await readTextFragmentEnvelope(request, target, filePath, range, attempts);
  }
  return await readBinaryFileEnvelope(request, target, filePath, headReader, attempts);
};

/**
 * The read pipeline: classifies the target deterministically, routes explicit URL, PID,
 * process, and binary file targets through the binary router, reads text file fragments
 * directly, and resolves dotted symbols through the ready-index discipline.
 */
export const knowledgeBaseRead = async (
  request: KnowledgeBaseReadRequest,
): Promise<KnowledgeBaseEnvelope> => {
  assertAllowedKnowledgeBaseRoot(request.root, request.allowedRoots);
  const headReader = request.headReader ?? defaultBinaryHeadReader;
  const target = request.target.trim();
  if (!target) {
    throw new Error('Read target is required.');
  }
  const shape = readTargetShape(target);
  const attempts: SearchAttempt[] = request.probe ? [request.probe] : [];
  if (shape === 'url' || shape === 'pid' || shape === 'process') {
    return await readExplicitTargetEnvelope(request, target, shape, attempts);
  }
  if (shape === 'file') {
    return await readFileTargetEnvelope(request, target, headReader, attempts);
  }
  const transport = request.transport;
  if (!transport) {
    return readSymbolNoTransportEnvelope(request, target, attempts);
  }
  return await readSymbolEnvelope(request, transport, target, attempts);
};
