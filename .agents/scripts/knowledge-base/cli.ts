/**
 * knowledge-base/cli.ts - the injectable dependency boundary and the command table for the
 * knowledge-base CLI. Every verb's run body is a named handler so the table stays a thin, flat
 * composition and each handler is individually small.
 */

import { resolve } from 'node:path';
import type { CommandBody, CommandDeclaration, ParsedInput } from '../../utils/cli/declaration.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import type { FileSystem } from '../../utils/filesystem.js';
import { nodeFileSystem, readText } from '../../utils/filesystem.js';
import {
  type AccessEventInput,
  accessLedgerPathFor,
  judgeSessionUsefulness,
  parseAccessEvent,
  recordAccessEvent,
  recordAdmissionJudgment,
  recordSearchAccess,
  reportSessionAccess,
} from '../../utils/knowledge-base/observability.js';
import type { OkfMetadata } from '../../utils/okf.js';
import { parseOkfConcept } from '../../utils/okf.js';
import { bunExecutor } from '../../utils/process.js';
import { defaultMoveSourceToTrash } from '../trash.js';
import {
  admitAndCaptureConcept,
  type CaptureDependency,
  defaultCaptureDependency,
} from './capture.js';
import { conceptIndexPath, isKbConceptPath, renderDirectoryIndex } from './concept.js';
import { importPlan, privateKnowledgeBaseRoot } from './import-plan.js';
import { type ReconciliationPlan, reconcileConcepts } from './reconcile.js';
import {
  buildKbInfo,
  searchKnowledgeBase,
  searchKnowledgeBaseBatch,
  searchKnowledgeBaseWithFallback,
} from './search.js';
import {
  conceptAccessHits,
  type KnowledgeBaseTelemetry,
  orderedSearchHitsForReceipt,
  readKnowledgeBaseConcept,
} from './telemetry.js';

type BatchSearchDependency = typeof searchKnowledgeBaseBatch;

type DiscoverDependency = typeof searchKnowledgeBaseWithFallback;

type ImportDependency = typeof importPlan;

export interface KnowledgeBaseDependencies {
  readonly batchSearch: BatchSearchDependency;
  readonly capture: CaptureDependency;
  readonly cwd?: () => string;
  readonly discover: DiscoverDependency;
  readonly fileSystem?: FileSystem;
  readonly importer: ImportDependency;
  readonly moveSourceToTrash: MoveSourceToTrashDependency;
  readonly reconcile: ReconcileDependency;
  readonly search: SearchDependency;
  readonly telemetry?: KnowledgeBaseTelemetry;
}

type MoveSourceToTrashDependency = typeof defaultMoveSourceToTrash;

type ReconcileDependency = typeof reconcileConcepts;

type SearchDependency = typeof searchKnowledgeBase;

const compactJson = (data: unknown): string => JSON.stringify(data);

const kbBody = <Data>(
  summary: string,
  positionals: string,
  arity: readonly [number, number],
  render: (data: Data) => string,
  run: (values: readonly string[], input: ParsedInput) => Data | Promise<Data>,
  options?: CommandBody<unknown>['options'],
): CommandBody<unknown> => ({
  arity,
  ...(options ? { options } : {}),
  positionals,
  renderText: render as (data: unknown) => string,
  run: (input) => run(input.positionals, input),
  summary,
});

const parseJsonInput = (text: string, label: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new UsageError(`${label} must be valid JSON.`);
  }
};

const plainText = (data: unknown): string => String(data);

const prettyJson = (data: unknown): string => JSON.stringify(data, null, 2);

const queryOf = (words: readonly string[]): string => {
  const query = words.join(' ').trim();
  if (!query) {
    throw new UsageError('A non-empty query is required.');
  }
  return query;
};

const removeSourceOption: CommandBody<unknown>['options'] = {
  'remove-source': {
    description: 'Move the source plan to ~/.Trash/ after a successful import.',
    type: 'boolean',
  },
};

const sessionIdReadOption: CommandBody<unknown>['options'] = {
  'session-id': {
    description: 'Attach the harness session ID for later usefulness analysis.',
    type: 'string',
  },
};

const sessionIdSearchOption: CommandBody<unknown>['options'] = {
  'session-id': {
    description: 'Attach the harness session ID for later access and usefulness analysis.',
    type: 'string',
  },
};

const defaultBatchSearchDependency: BatchSearchDependency = searchKnowledgeBaseBatch;

const defaultDiscoverDependency: DiscoverDependency = searchKnowledgeBaseWithFallback;

const defaultImportDependency: ImportDependency = importPlan;

const defaultReconcileDependency: ReconcileDependency = reconcileConcepts;

const defaultSearchDependency: SearchDependency = searchKnowledgeBase;

const defaultDependencies: KnowledgeBaseDependencies = {
  batchSearch: defaultBatchSearchDependency,
  capture: defaultCaptureDependency,
  discover: defaultDiscoverDependency,
  importer: defaultImportDependency,
  moveSourceToTrash: defaultMoveSourceToTrash,
  reconcile: defaultReconcileDependency,
  search: defaultSearchDependency,
};

const captureRun = async (
  dependencies: KnowledgeBaseDependencies,
  [kbRoot = '', relativePath = '', metadataJson = '', body = '', evidence = '']: readonly string[],
) => {
  if (![kbRoot, relativePath, metadataJson, body, evidence].every(Boolean)) {
    throw new UsageError('Every capture argument must be non-empty.');
  }
  const metadata = parseJsonInput(metadataJson, 'KB capture metadata') as OkfMetadata;
  return admitAndCaptureConcept(
    dependencies.fileSystem ?? nodeFileSystem,
    kbRoot,
    relativePath,
    metadata,
    body,
    evidence,
    dependencies.capture,
    dependencies.telemetry,
  );
};

const conceptIndexRun = ([value = '']: readonly string[]): string => {
  if (!isKbConceptPath(value)) {
    throw new UsageError(`Invalid KB concept path: ${value}`);
  }
  return conceptIndexPath(value);
};

const importPlanRun = async (
  dependencies: KnowledgeBaseDependencies,
  [planPath = '']: readonly string[],
  input: ParsedInput,
) => {
  const absolutePlanPath = resolve((dependencies.cwd ?? (() => process.cwd()))(), planPath);
  const receipt = await dependencies.importer(
    dependencies.fileSystem ?? nodeFileSystem,
    privateKnowledgeBaseRoot(),
    absolutePlanPath,
    dependencies.telemetry,
  );
  const retiredTo =
    input.values['remove-source'] === true
      ? await dependencies.moveSourceToTrash(absolutePlanPath)
      : undefined;
  return { ...receipt, retiredTo };
};

const judgeUsefulnessRun = (
  dependencies: KnowledgeBaseDependencies,
  [kbRoot = '', sessionId = '']: readonly string[],
) => (dependencies.telemetry?.usefulness ?? judgeSessionUsefulness)(kbRoot, sessionId);

const logEventRun = async (
  dependencies: KnowledgeBaseDependencies,
  [kbRoot = '', eventPath = '']: readonly string[],
) => {
  if (!eventPath.startsWith('/')) {
    throw new UsageError('The telemetry event path must be absolute.');
  }
  const fileSystem = dependencies.fileSystem ?? nodeFileSystem;
  const event = parseAccessEvent(
    parseJsonInput(await readText(fileSystem, eventPath), 'KB telemetry event'),
  ) as AccessEventInput;
  const eventId = await (dependencies.telemetry?.event ?? recordAccessEvent)(kbRoot, event);
  return { eventId, ledgerPath: accessLedgerPathFor(kbRoot) };
};

const readRun = (
  dependencies: KnowledgeBaseDependencies,
  [kbRoot = '', relativePath = '']: readonly string[],
  input: ParsedInput,
) => {
  const fileSystem = dependencies.fileSystem ?? nodeFileSystem;
  const sessionValue = input.values['session-id'];
  const sessionId = typeof sessionValue === 'string' ? sessionValue : undefined;
  return readKnowledgeBaseConcept(
    fileSystem,
    kbRoot,
    relativePath,
    sessionId,
    dependencies.telemetry,
  );
};

const reconcileRun = async (
  dependencies: KnowledgeBaseDependencies,
  [kbRoot = '', requestPath = '']: readonly string[],
) => {
  if (!requestPath.startsWith('/')) {
    throw new UsageError('The reconciliation request path must be absolute.');
  }
  const fileSystem = dependencies.fileSystem ?? nodeFileSystem;
  const plan = parseJsonInput(
    await readText(fileSystem, requestPath),
    'KB reconciliation request',
  ) as ReconciliationPlan;
  return dependencies.reconcile(fileSystem, kbRoot, plan, dependencies.telemetry);
};

const renderIndexRun = ([title = '', ...items]: readonly string[]): string =>
  renderDirectoryIndex(title, items);

const reportRun = (
  dependencies: KnowledgeBaseDependencies,
  [kbRoot = '', sessionId = '']: readonly string[],
) => (dependencies.telemetry?.report ?? reportSessionAccess)(kbRoot, sessionId);

const searchBatchRun = async (
  dependencies: KnowledgeBaseDependencies,
  [kbRoot = '', ...queries]: readonly string[],
  input: ParsedInput,
) => {
  const fileSystem = dependencies.fileSystem ?? nodeFileSystem;
  const results = await dependencies.batchSearch(fileSystem, bunExecutor, kbRoot, queries);
  const sessionValue = input.values['session-id'];
  const sessionId = typeof sessionValue === 'string' ? sessionValue : undefined;
  for (const result of results) {
    await dependencies.telemetry?.search(kbRoot, {
      orderedHits: orderedSearchHitsForReceipt(result.receipt),
      query: result.query,
      ...(sessionId ? { sessionId } : {}),
    });
  }
  return results;
};

const searchBody = (
  dependencies: KnowledgeBaseDependencies,
  related: boolean,
): CommandBody<unknown> => {
  const fileSystem = dependencies.fileSystem ?? nodeFileSystem;
  return kbBody(
    related
      ? 'Return the concepts related to a query together with the KB info.'
      : 'Search the private KB, falling back to repository discovery.',
    '<kb-root> <query...>',
    [2, Number.POSITIVE_INFINITY],
    prettyJson,
    async ([kbRoot = '', ...words], input) => {
      const query = queryOf(words);
      const sessionValue = input.values['session-id'];
      const sessionId = typeof sessionValue === 'string' ? sessionValue : undefined;
      if (related) {
        const [concepts, kbInfo] = await Promise.all([
          dependencies.search(fileSystem, kbRoot, query),
          buildKbInfo(fileSystem, kbRoot),
        ]);
        await dependencies.telemetry?.search(kbRoot, {
          orderedHits: conceptAccessHits(concepts),
          query,
          ...(sessionId ? { sessionId } : {}),
        });
        return { concepts, kbInfo };
      }
      const receipt = await dependencies.discover(fileSystem, bunExecutor, kbRoot, query);
      await dependencies.telemetry?.search(kbRoot, {
        orderedHits: orderedSearchHitsForReceipt(receipt),
        query,
        ...(sessionId ? { sessionId } : {}),
      });
      return receipt;
    },
    sessionIdSearchOption,
  );
};

const validateRun = async (
  dependencies: KnowledgeBaseDependencies,
  [value = '']: readonly string[],
) => {
  const fileSystem = dependencies.fileSystem ?? nodeFileSystem;
  parseOkfConcept(await readText(fileSystem, value));
  return 'okf: passed';
};

export const createCommand = (
  overrides: Partial<KnowledgeBaseDependencies> = {},
): CommandDeclaration<unknown> => {
  const dependencies = { ...defaultDependencies, ...overrides };
  return {
    commands: {
      capture: kbBody(
        'Judge and capture one OKF concept, then refresh navigation indexes.',
        '<kb-root> <relative-path> <metadata-json> <body> <evidence>',
        [5, 5],
        compactJson,
        (values) => captureRun(dependencies, values),
      ),
      'concept-index': kbBody(
        'Print the index path of one KB concept path.',
        '<concept-path>',
        [1, 1],
        plainText,
        (values) => conceptIndexRun(values),
      ),
      'import-plan': kbBody(
        'Import one completed plan; --remove-source moves the source plan to ~/.Trash/ after a successful import.',
        '<plan-path>',
        [1, 1],
        prettyJson,
        (values, input) => importPlanRun(dependencies, values, input),
        removeSourceOption,
      ),
      'judge-usefulness': kbBody(
        'Run the deterministic, evidence-bound usefulness judgment for one completed session.',
        '<kb-root> <session-id>',
        [2, 2],
        prettyJson,
        (values) => judgeUsefulnessRun(dependencies, values),
      ),
      'log-event': kbBody(
        'Append one harness-neutral access, outcome, feedback, or ablation event.',
        '<kb-root> <absolute-event-json-path>',
        [2, 2],
        prettyJson,
        (values) => logEventRun(dependencies, values),
      ),
      read: kbBody(
        'Read one OKF concept and log the exact content revision accessed.',
        '<kb-root> <concept-relative-path>',
        [2, 2],
        prettyJson,
        (values, input) => readRun(dependencies, values, input),
        sessionIdReadOption,
      ),
      reconcile: kbBody(
        'Reconcile a planned set of concepts from a JSON request file.',
        '<kb-root> <absolute-request-json-path>',
        [2, 2],
        compactJson,
        (values) => reconcileRun(dependencies, values),
      ),
      related: searchBody(dependencies, true),
      'render-index': kbBody(
        'Render a directory index for a title and its items.',
        '<title> [item...]',
        [1, Number.POSITIVE_INFINITY],
        plainText,
        (values) => renderIndexRun(values),
      ),
      report: kbBody(
        'Report ordered searches and access events captured for one session.',
        '<kb-root> <session-id>',
        [2, 2],
        prettyJson,
        (values) => reportRun(dependencies, values),
      ),
      search: searchBody(dependencies, false),
      'search-batch': kbBody(
        'Search the private KB for 1-4 unique queries in one run.',
        '<kb-root> <query...>',
        [2, Number.POSITIVE_INFINITY],
        prettyJson,
        (values, input) => searchBatchRun(dependencies, values, input),
        sessionIdSearchOption,
      ),
      validate: kbBody(
        'Validate one OKF concept file.',
        '<concept-path>',
        [1, 1],
        plainText,
        (values) => validateRun(dependencies, values),
      ),
    },
    script: 'scripts/knowledge-base.ts',
    summary: 'Private knowledge-base lookup, capture, reconciliation, and plan import.',
  };
};

export const command = createCommand({
  telemetry: {
    admission: recordAdmissionJudgment,
    event: recordAccessEvent,
    report: reportSessionAccess,
    search: recordSearchAccess,
    usefulness: judgeSessionUsefulness,
  },
});
