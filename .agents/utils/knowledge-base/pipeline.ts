import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { errorMessage } from '../cli/errors.js';
import type { CommandExecutor } from '../process.js';
import { runBinaryGate } from './binary/router.js';
import {
  assertAllowedKnowledgeBaseRoot,
  backendCall,
  callAttempt,
  capDetail,
  freshneshDependencies,
  type KnowledgeBaseDiscoverRequest,
  type KnowledgeBaseEnvelope,
  type KnowledgeBaseResult,
  redactEnvelope,
  searchLimit,
  skippedAttempt,
  transportKind,
} from './envelope.js';
import { ensureFreshIndex, type FallbackReason } from './freshness.js';
import {
  detailMaxChars,
  rankedRgSearch,
  resultsPerSlot,
  type SearchAttempt,
  type SearchFallbackReceipt,
  skippedRgAttempts,
} from './search-fallback.js';
import {
  knowledgeBaseProjectForRoot,
  type ParsedRow,
  type ParsedSearchCode,
  type ParsedSearchGraph,
  parseIndexStatus,
  parseListProjects,
  parseSearchCode,
  parseSearchGraph,
} from './status-parser.js';
import type { KnowledgeBaseTransport } from './transport.js';

/** The resolved index state of one search: which index answered, and whether a job refreshed it. */
type DiscoverIndexState = {
  readonly fallbackReason: FallbackReason | null;
  readonly index: string | null;
  readonly indexedAt: string | null;
  readonly indexUsable: boolean;
  readonly refreshed: boolean;
};

/** One search outcome: the located results, the answering source, and the spill file. */
type DiscoverOutcome = {
  readonly results: readonly KnowledgeBaseResult[];
  readonly source: KnowledgeBaseEnvelope['source'];
  readonly spillFile: string | null;
};

interface IndexState {
  readonly attempts: readonly SearchAttempt[];
  readonly caveats: readonly string[];
  readonly index: string | null;
  readonly indexedAt: string | null;
  readonly listFailed: boolean;
  readonly usable: boolean;
}

const connectionLineChars = 160;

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

const connectStage = async (
  transport: KnowledgeBaseTransport,
  project: string,
  query: string,
  rows: readonly ParsedRow[],
): Promise<{
  readonly attempts: readonly SearchAttempt[];
  readonly results: readonly KnowledgeBaseResult[];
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

const defaultSpillWrite = (path: string, content: string): Promise<void> =>
  Bun.write(path, content).then(() => undefined);

/** The follow-up hints of one search receipt: the snippet read, and transport restoration. */
const discoverNextSteps = (
  request: KnowledgeBaseDiscoverRequest,
  results: readonly KnowledgeBaseResult[],
): readonly string[] => {
  const next: string[] = results.some((result) => result.kind === 'symbol')
    ? ['read <approved-root> <qualified-name> for one snippet']
    : [];
  if (results.length === 0 && !request.transport && request.discoveryMode !== 'private-kb-local') {
    next.push('Restore the backend transport for indexed discovery.');
  }
  return next;
};

/** The reliability note of one search receipt: the private-KB line, or the index-readiness line. */
const discoverReliabilityNote = (
  request: KnowledgeBaseDiscoverRequest,
  state: DiscoverIndexState,
): string =>
  request.discoveryMode === 'private-kb-local'
    ? 'Private KB local-only search.'
    : `${state.indexUsable ? `Index ${state.index} ready.` : 'No usable project index for this run.'}${
        request.indexHint ? ` (requested index: ${request.indexHint})` : ''
      }`;

/** Assembles the unified search envelope: the receipt fields and the backend-store redaction. */
const discoverEnvelope = (
  request: KnowledgeBaseDiscoverRequest,
  query: string,
  attempts: readonly SearchAttempt[],
  caveats: readonly string[],
  state: DiscoverIndexState,
  outcome: DiscoverOutcome,
): KnowledgeBaseEnvelope => {
  const privateKbLocal = request.discoveryMode === 'private-kb-local';
  const found = outcome.results.length > 0;
  return redactEnvelope({
    attempts,
    found,
    next: discoverNextSteps(request, outcome.results),
    ok: true,
    query: { index: state.index, input: [query], root: request.root },
    reliability: {
      backend:
        request.transport && !privateKbLocal
          ? `codebase-memory-mcp via ${request.transport.kind}`
          : null,
      caveats,
      fallbackReason: state.fallbackReason,
      indexedAt: state.indexedAt,
      note: discoverReliabilityNote(request, state),
      refreshed: state.refreshed,
      ...(outcome.spillFile === null ? {} : { spillFile: outcome.spillFile }),
    },
    results: outcome.results,
    source: outcome.source,
    status: found ? 'found' : 'empty',
    transport: privateKbLocal ? 'none' : transportKind(request.transport),
    verb: 'search',
  });
};

const filenameResults = (output: string): readonly KnowledgeBaseResult[] =>
  output
    .split('\n')
    .filter((line) => line.startsWith('/') && !line.includes(':'))
    .slice(0, 20)
    .map((path) => ({ detail: null, kind: 'file' as const, location: path, name: path }));

const literalLineResults = (output: string): readonly KnowledgeBaseResult[] =>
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
): { readonly results: readonly KnowledgeBaseResult[]; readonly truncated: boolean } => {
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

const loadIndexState = async (
  transport: KnowledgeBaseTransport,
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
    index = knowledgeBaseProjectForRoot(root, parseListProjects(listed.result.text));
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

/** Runs the transport discipline for one search: load the index, then refresh it when eligible. */
const discoverTransportState = async (
  request: KnowledgeBaseDiscoverRequest,
  transport: KnowledgeBaseTransport,
  attempts: SearchAttempt[],
  caveats: string[],
): Promise<DiscoverIndexState> => {
  let state = await loadIndexState(transport, request.root);
  attempts.push(...state.attempts);
  let refreshed = false;
  let fallbackReason: FallbackReason | null = null;
  if (!state.listFailed && (state.index === null || state.usable)) {
    const refresh = await ensureFreshIndex({
      dependencies: request.freshness ?? freshneshDependencies(request.executor),
      index: state.index,
      indexedAt: state.indexedAt,
      root: request.root,
      transport,
    });
    attempts.push(...refresh.attempts);
    refreshed = refresh.refreshed;
    fallbackReason = refresh.fallbackReason;
    if (refresh.refreshed) {
      state = await loadIndexState(transport, request.root);
      attempts.push(...state.attempts);
    } else {
      caveats.push(...refresh.caveats);
    }
  }
  caveats.push(...state.caveats);
  return {
    fallbackReason,
    index: state.index,
    indexedAt: state.indexedAt,
    indexUsable: state.usable,
    refreshed,
  };
};

/** Resolves the index state once: the private-KB skip, the transport discipline, or no transport. */
const discoverIndexState = async (
  request: KnowledgeBaseDiscoverRequest,
  attempts: SearchAttempt[],
  caveats: string[],
): Promise<DiscoverIndexState> => {
  const empty = { fallbackReason: null, index: null, indexedAt: null, indexUsable: false };
  if (request.discoveryMode === 'private-kb-local') {
    attempts.push(
      skippedAttempt(
        'resolve-index',
        'Skipped: private KB local-only mode searches the configured KB root directly.',
      ),
    );
    return { ...empty, refreshed: false };
  }
  if (request.transport) {
    return await discoverTransportState(request, request.transport, attempts, caveats);
  }
  caveats.push('No backend transport answered; answered from the local staged fallback.');
  return { ...empty, refreshed: false };
};

/**
 * The deterministic OS-temp spill path for one root and query; reusing the same path keeps
 * repeat invocations on one spill file instead of accumulating unique temp files.
 */
export const stagedSpillPath = (root: string, query: string): string =>
  `${tmpdir()}/knowledge-base-spill-${createHash('sha256')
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
  readonly results: readonly KnowledgeBaseResult[];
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

/** Answers from the local staged fallback: the rg attempt, the binary gate, and the spill file. */
const discoverFallbackResults = async (
  request: KnowledgeBaseDiscoverRequest,
  query: string,
  gateRunner: typeof runBinaryGate,
  attempts: SearchAttempt[],
  caveats: string[],
): Promise<DiscoverOutcome> => {
  const fallback = await localFallback(request.executor, query, request.root, gateRunner, {
    raw: request.raw,
    spillWrite: request.spillWrite,
  });
  attempts.push(...fallback.attempts, ...fallback.gateAttempts);
  caveats.push(...fallback.caveats);
  if (fallback.gateFound) {
    return {
      results: [
        { detail: capDetail(fallback.gateOutput), kind: 'binary', location: null, name: null },
        ...fallback.results,
      ],
      source: 'binary',
      spillFile: fallback.spillFile,
    };
  }
  if (fallback.results.length > 0) {
    return { results: [...fallback.results], source: 'fallback', spillFile: fallback.spillFile };
  }
  return { results: [], source: 'none', spillFile: fallback.spillFile };
};

const symbolResult = (row: ParsedRow): KnowledgeBaseResult => ({
  detail: row.rank ? `${row.label} rank ${row.rank}` : row.label,
  kind: row.label === 'Section' ? 'section' : 'symbol',
  location: `${row.file}:${row.lines}`,
  name: row.qn,
});

/** Answers from the compact code discovery stage, or reports no result when the table is empty. */
const discoverCodeStage = (
  parsed: ParsedSearchCode | undefined,
  caveats: string[],
): DiscoverOutcome => {
  if (!parsed || parsed.rows.length === 0) {
    return { results: [], source: 'none', spillFile: null };
  }
  if (parsed.hasMore) {
    caveats.push('Code results truncated by the search limit.');
  }
  caveats.push('The indexed snapshot may differ from the working tree.');
  return { results: parsed.rows.map(symbolResult), source: 'code', spillFile: null };
};

/** Answers from the graph discovery stage: located symbols plus the connection receipt. */
const discoverGraphStage = async (
  transport: KnowledgeBaseTransport,
  index: string,
  query: string,
  parsed: ParsedSearchGraph,
  attempts: SearchAttempt[],
  caveats: string[],
): Promise<DiscoverOutcome> => {
  if (parsed.hasMore) {
    caveats.push('Graph results truncated by the search limit.');
  }
  caveats.push('The indexed snapshot may differ from the working tree.');
  attempts.push(skippedAttempt('search-code', 'Skipped because search-graph found a match.'));
  const connected = await connectStage(transport, index, query, parsed.rows);
  attempts.push(...connected.attempts);
  return {
    results: [
      ...parsed.rows.slice(0, searchLimit - connected.results.length).map(symbolResult),
      ...connected.results,
    ],
    source: 'graph',
    spillFile: null,
  };
};

/** Runs the indexed discovery stages once: graph discovery first, then one compact code search. */
const discoverIndexedResults = async (
  transport: KnowledgeBaseTransport,
  index: string,
  query: string,
  attempts: SearchAttempt[],
  caveats: string[],
): Promise<DiscoverOutcome> => {
  const graph = await callAttempt(
    transport,
    backendCall('search_graph', { limit: searchLimit, project: index, query }),
    'search-graph',
  );
  attempts.push(graph.attempt);
  const graphParsed =
    graph.attempt.status === 'error' ? undefined : parseSearchGraph(graph.result.text);
  if (graphParsed && graphParsed.rows.length > 0) {
    return await discoverGraphStage(transport, index, query, graphParsed, attempts, caveats);
  }
  const code = await callAttempt(
    transport,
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
  return discoverCodeStage(codeParsed, caveats);
};

/**
 * The deterministic search pipeline: use full code search for single-token queries,
 * graph discovery for multi-token queries, and the staged local fallback when indexed
 * discovery finds nothing.
 */
export const knowledgeBaseDiscover = async (
  request: KnowledgeBaseDiscoverRequest,
  gateRunner: typeof runBinaryGate = runBinaryGate,
): Promise<KnowledgeBaseEnvelope> => {
  assertAllowedKnowledgeBaseRoot(request.root, request.allowedRoots);
  const query = request.query.trim();
  if (!query) {
    throw new Error('Search query is required.');
  }
  const attempts: SearchAttempt[] =
    request.discoveryMode === 'private-kb-local' || !request.probe ? [] : [request.probe];
  const caveats: string[] = [];
  const state = await discoverIndexState(request, attempts, caveats);
  const transport = request.transport;
  const index = state.index;
  let outcome: DiscoverOutcome = { results: [], source: 'none', spillFile: null };
  if (state.indexUsable && transport && index) {
    outcome = await discoverIndexedResults(transport, index, query, attempts, caveats);
  }
  if (outcome.results.length === 0) {
    outcome = await discoverFallbackResults(request, query, gateRunner, attempts, caveats);
  } else {
    attempts.push(
      ...skippedRgAttempts(request.root, query, 'Skipped because indexed search found a match.'),
    );
  }
  return discoverEnvelope(request, query, attempts, caveats, state, outcome);
};
