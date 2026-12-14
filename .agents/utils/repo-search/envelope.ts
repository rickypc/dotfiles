import { stat } from 'node:fs/promises';
import type { BinaryHeadReader } from '../binary/router.js';
import { errorMessage } from '../cli/errors.js';
import type { CommandExecutor } from '../process.js';
import type { SearchAttempt } from '../search-fallback.js';
import type { FallbackReason, FreshnessDependencies } from './freshness.js';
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

export const canonicalPath = (path: string): string => path.replace(/\/+$/u, '');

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

export const containsPath = (parent: string, child: string): boolean =>
  child === parent || child.startsWith(`${parent}/`);

/** The default freshness dependencies: the injected executor, the clock, and stat mtime reads. */
export const freshneshDependencies = (executor: CommandExecutor): FreshnessDependencies => ({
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

export const skippedAttempt = (strategy: string, detail: string): SearchAttempt => ({
  command: strategy,
  detail,
  status: 'skipped',
  strategy,
});

export const transportKind = (
  transport: RepoSearchTransport | null,
): RepoSearchEnvelope['transport'] => transport?.kind ?? 'none';
