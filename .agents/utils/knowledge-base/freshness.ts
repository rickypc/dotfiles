import type { CommandExecutor } from '../process.js';
import type { SearchAttempt } from './search-fallback.js';
import type { KnowledgeBaseBackendCall, KnowledgeBaseTransport } from './transport.js';

/** The wall-clock cap for one index job, in milliseconds. */
export const REFRESH_CAP_MS = 20_000;

/** Delay between two index job status polls, in milliseconds. */
export const POLL_INTERVAL_MS = 500;

export interface EnsureFreshIndexRequest {
  readonly dependencies: FreshnessDependencies;
  /** The resolved project index, or null when the backend has no index for the root. */
  readonly index: string | null;
  readonly indexedAt: string | null;
  readonly root: string;
  readonly transport: KnowledgeBaseTransport;
}

export interface EnsureFreshIndexResult {
  readonly attempts: readonly SearchAttempt[];
  readonly caveats: readonly string[];
  /** True when the call created the first index for the root. */
  readonly created: boolean;
  readonly fallbackReason: FallbackReason | null;
  /** True only when an index job finished successfully during this call. */
  readonly refreshed: boolean;
}

/** The fixed reasons a call answered without a completed index job. */
export type FallbackReason =
  | 'index-create-failed'
  | 'index-created-timeout'
  | 'refresh-failed'
  | 'refresh-timeout'
  | 'root-not-allowed';

export interface FreshnessDependencies {
  readonly executor: CommandExecutor;
  readonly now: () => number;
  readonly sleep: (milliseconds: number) => Promise<void>;
  /** Modification time in epoch milliseconds, or null when the path no longer exists. */
  readonly statMtimeMs: (path: string) => Promise<number | null>;
}

export interface IndexJobResult {
  readonly attempts: readonly SearchAttempt[];
  readonly detail: string;
  readonly rootNotAllowed: boolean;
  readonly state: IndexJobState;
}

export type IndexJobState = 'failed' | 'succeeded' | 'timeout';

export type IndexStaleness = 'fresh' | 'stale' | 'unchecked';

const jobStatePattern = /"state"\s*:\s*"(\w+)"/u;
const rootRefusalPattern = /outside the allowed root/iu;
const detailLimit = 200;

const allowRootCommand = (root: string): string =>
  `Backend refused the root; run in a terminal: codebase-memory-mcp allow-root ${root}`;

const attemptOf = (
  strategy: string,
  call: KnowledgeBaseBackendCall,
  status: SearchAttempt['status'],
  detail: string,
): SearchAttempt => ({
  command: `index:${call.tool}`,
  detail: detail.slice(0, detailLimit),
  status,
  strategy,
});

const callOnce = async (
  transport: KnowledgeBaseTransport,
  call: KnowledgeBaseBackendCall,
): Promise<{ readonly isError: boolean; readonly text: string }> => {
  try {
    const answered = await transport.call(call);
    return {
      isError: answered.isError,
      text: answered.isError ? (answered.error ?? answered.text) : answered.text,
    };
  } catch (error) {
    return { isError: true, text: error instanceof Error ? error.message : String(error) };
  }
};

const changedPaths = (listing: string): readonly string[] => [
  ...new Set(listing.split('\n').filter((line) => line.length > 0)),
];

const anyChangedFileNewer = async (
  root: string,
  porcelain: string,
  indexedMs: number,
  dependencies: FreshnessDependencies,
): Promise<boolean> => {
  for (const path of changedPaths(porcelain)) {
    const modified = await dependencies.statMtimeMs(`${root}/${path}`);
    if (modified !== null && modified > indexedMs) {
      return true;
    }
  }
  return false;
};

const failureCaveat = (
  request: EnsureFreshIndexRequest,
  job: IndexJobResult,
  reason: FallbackReason,
): string => {
  if (job.rootNotAllowed) {
    return allowRootCommand(request.root);
  }
  return request.index === null
    ? `The first index did not finish (${reason}); answered from the staged local fallback.`
    : `Index refresh did not finish (${reason}); answered from the index of ${request.indexedAt ?? 'unknown time'}.`;
};

const gitCall = async (
  executor: CommandExecutor,
  root: string,
  args: readonly string[],
): Promise<{ readonly code: number; readonly stdout: string }> => {
  const answered = await executor({ args, command: 'git', cwd: root, timeoutMs: 5000 });
  return { code: answered.code, stdout: answered.stdout };
};

const headIsNewer = async (
  root: string,
  indexedMs: number,
  executor: CommandExecutor,
): Promise<boolean> => {
  const head = await gitCall(executor, root, ['log', '-1', '--format=%cI', '--', '.']);
  return head.code === 0 && Date.parse(head.stdout.trim()) > indexedMs;
};

/**
 * Decides whether the index trails the working tree: stale when HEAD's commit time or the
 * modification time of any changed or untracked file is later than the index time. Deleted paths
 * are ignored because they have no modification time. A non-git root or an unreadable index time
 * is unchecked, never guessed.
 */
export const isIndexStale = async (
  root: string,
  indexedAt: string | null,
  dependencies: FreshnessDependencies,
): Promise<IndexStaleness> => {
  const indexedMs = indexedAt === null ? Number.NaN : Date.parse(indexedAt);
  if (Number.isNaN(indexedMs)) {
    return 'unchecked';
  }
  const inside = await gitCall(dependencies.executor, root, ['rev-parse', '--is-inside-work-tree']);
  if (inside.code !== 0) {
    return 'unchecked';
  }
  if (await headIsNewer(root, indexedMs, dependencies.executor)) {
    return 'stale';
  }
  const tracked = await gitCall(dependencies.executor, root, [
    'diff',
    '--name-only',
    '--relative',
    'HEAD',
  ]);
  const untracked = await gitCall(dependencies.executor, root, [
    'ls-files',
    '-o',
    '--exclude-standard',
  ]);
  if (tracked.code !== 0 || untracked.code !== 0) {
    return 'unchecked';
  }
  const listing = `${tracked.stdout}\n${untracked.stdout}`;
  return (await anyChangedFileNewer(root, listing, indexedMs, dependencies)) ? 'stale' : 'fresh';
};

const pollState = (polled: { readonly isError: boolean; readonly text: string }): string =>
  polled.isError ? 'failed' : (jobStatePattern.exec(polled.text)?.[1] ?? 'running');

export const reasonFor = (job: IndexJobResult, creating: boolean): FallbackReason => {
  if (job.rootNotAllowed) {
    return 'root-not-allowed';
  }
  if (job.state === 'timeout') {
    return creating ? 'index-created-timeout' : 'refresh-timeout';
  }
  return creating ? 'index-create-failed' : 'refresh-failed';
};

const terminalResult = (
  state: string,
  text: string,
  statusCall: KnowledgeBaseBackendCall,
  attempts: SearchAttempt[],
): IndexJobResult | null => {
  if (state === 'succeeded') {
    attempts.push(attemptOf('index-job', statusCall, 'found', 'succeeded'));
    return { attempts, detail: 'succeeded', rootNotAllowed: false, state: 'succeeded' };
  }
  if (state === 'failed' || state === 'cancelled') {
    attempts.push(attemptOf('index-job', statusCall, 'error', text || state));
    return { attempts, detail: text || state, rootNotAllowed: false, state: 'failed' };
  }
  return null;
};

const pollIndexJob = async (
  transport: KnowledgeBaseTransport,
  statusCall: KnowledgeBaseBackendCall,
  dependencies: FreshnessDependencies,
  attempts: SearchAttempt[],
  window: { readonly capMs: number; readonly startedAt: number },
): Promise<IndexJobResult> => {
  while (dependencies.now() - window.startedAt < window.capMs) {
    const polled = await callOnce(transport, statusCall);
    const done = terminalResult(pollState(polled), polled.text, statusCall, attempts);
    if (done) {
      return done;
    }
    await dependencies.sleep(POLL_INTERVAL_MS);
  }
  const detail = `no terminal state in ${window.capMs} ms`;
  attempts.push(attemptOf('index-job', statusCall, 'error', detail));
  return { attempts, detail, rootNotAllowed: false, state: 'timeout' };
};

/**
 * Runs one asynchronous full index job for the root and polls its status until it succeeds,
 * fails, or the cap passes. Mode `fast` is never used: it leaves scripts and tests out of the index.
 */
export const runIndexJob = async (
  transport: KnowledgeBaseTransport,
  root: string,
  dependencies: FreshnessDependencies,
  capMs: number = REFRESH_CAP_MS,
): Promise<IndexJobResult> => {
  const startedAt = dependencies.now();
  const startCall: KnowledgeBaseBackendCall = {
    args: { async: true, mode: 'full', repo_path: root },
    timeoutMs: capMs,
    tool: 'index_repository',
  };
  const started = await callOnce(transport, startCall);
  const attempts: SearchAttempt[] = [
    attemptOf('index-job', startCall, started.isError ? 'error' : 'found', started.text),
  ];
  if (started.isError) {
    return {
      attempts,
      detail: started.text,
      rootNotAllowed: rootRefusalPattern.test(started.text),
      state: 'failed',
    };
  }
  const statusCall: KnowledgeBaseBackendCall = {
    args: { repo_path: root, status: true },
    timeoutMs: capMs,
    tool: 'index_repository',
  };
  return pollIndexJob(transport, statusCall, dependencies, attempts, { capMs, startedAt });
};

/**
 * The single owner of index freshness: creates the first full index when none exists, refreshes a
 * stale one, and reports the outcome so the caller can answer from the best available index.
 */
export const ensureFreshIndex = async (
  request: EnsureFreshIndexRequest,
): Promise<EnsureFreshIndexResult> => {
  const creating = request.index === null;
  if (!creating) {
    const staleness = await isIndexStale(request.root, request.indexedAt, request.dependencies);
    if (staleness !== 'stale') {
      return { attempts: [], caveats: [], created: false, fallbackReason: null, refreshed: false };
    }
  }
  const job = await runIndexJob(request.transport, request.root, request.dependencies);
  if (job.state === 'succeeded') {
    return {
      attempts: job.attempts,
      caveats: [],
      created: creating,
      fallbackReason: null,
      refreshed: true,
    };
  }
  const reason = reasonFor(job, creating);
  return {
    attempts: job.attempts,
    caveats: [failureCaveat(request, job, reason)],
    created: false,
    fallbackReason: reason,
    refreshed: false,
  };
};
