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
import type { OkfMetadata } from '../../utils/knowledge-base/okf.js';
import { parseOkfConcept } from '../../utils/knowledge-base/okf.js';
import { bunExecutor } from '../../utils/process.js';
import {
  admitAndCaptureConcept,
  type CaptureDependency,
  defaultCaptureDependency,
} from './capture.js';
import { conceptIndexPath, isKbConceptPath, renderDirectoryIndex } from './concept.js';
import { distillPlan } from './distill-plan.js';
import { fileCommands } from './files-cli.js';
import { type NarrowReceipt, narrowConcepts, renderNarrow } from './narrow.js';
import { type ReconciliationPlan, reconcileConcepts } from './reconcile.js';
import { assertDestinationScope, type ProjectScope, projectScopeOfCwd } from './scope.js';
import { buildKbInfo, searchKnowledgeBase, searchKnowledgeBaseBatch } from './search.js';
import {
  conceptAccessHits,
  type KnowledgeBaseTelemetry,
  orderedSearchHitsForReceipt,
  readKnowledgeBaseConcept,
} from './telemetry.js';

type BatchSearchDependency = typeof searchKnowledgeBaseBatch;

type DistillDependency = typeof distillPlan;

export interface KnowledgeBaseDependencies {
  readonly batchSearch: BatchSearchDependency;
  readonly capture: CaptureDependency;
  readonly cwd?: () => string;
  readonly distiller: DistillDependency;
  readonly fileSystem?: FileSystem;
  readonly reconcile: ReconcileDependency;
  readonly search: SearchDependency;
  readonly telemetry?: KnowledgeBaseTelemetry;
}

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

const defaultDistillDependency: DistillDependency = distillPlan;

const defaultReconcileDependency: ReconcileDependency = reconcileConcepts;

const defaultSearchDependency: SearchDependency = searchKnowledgeBase;

const defaultDependencies: KnowledgeBaseDependencies = {
  batchSearch: defaultBatchSearchDependency,
  capture: defaultCaptureDependency,
  distiller: defaultDistillDependency,
  reconcile: defaultReconcileDependency,
  search: defaultSearchDependency,
};

const captureRun = async (
  dependencies: KnowledgeBaseDependencies,
  [kbRoot = '', relativePath = '', metadataJson = '', body = '', evidence = '']: readonly string[],
  input: ParsedInput,
) => {
  if (![kbRoot, relativePath, metadataJson, body, evidence].every(Boolean)) {
    throw new UsageError('Every capture argument must be non-empty.');
  }
  assertDestinationScope(
    relativePath,
    await projectScopeFor(dependencies, input),
    typeof input.values.project === 'string' ? input.values.project : undefined,
  );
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

const distillPlanRun = (
  dependencies: KnowledgeBaseDependencies,
  [planPath = '']: readonly string[],
) =>
  dependencies.distiller(
    dependencies.fileSystem ?? nodeFileSystem,
    resolve((dependencies.cwd ?? (() => process.cwd()))(), planPath),
  );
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
  input: ParsedInput,
) => {
  if (!requestPath.startsWith('/')) {
    throw new UsageError('The reconciliation request path must be absolute.');
  }
  const fileSystem = dependencies.fileSystem ?? nodeFileSystem;
  const plan = parseJsonInput(
    await readText(fileSystem, requestPath),
    'KB reconciliation request',
  ) as ReconciliationPlan;
  const projectScope = await projectScopeFor(dependencies, input);
  for (const operation of plan.operations) {
    assertDestinationScope(
      operation.relativePath,
      projectScope,
      typeof input.values.project === 'string' ? input.values.project : undefined,
    );
  }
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

const projectOption: CommandBody<unknown>['options'] = {
  project: {
    description:
      'The project scope: the project root path with dashes. Default: the root found from the working directory by its .git or package.json.',
    type: 'string',
  },
  ...sessionIdSearchOption,
};
const projectScopeFor = async (
  dependencies: KnowledgeBaseDependencies,
  input: ParsedInput,
): Promise<ProjectScope> => {
  const found = await projectScopeOfCwd(
    dependencies.fileSystem ?? nodeFileSystem,
    (dependencies.cwd ?? (() => process.cwd()))(),
  );
  return typeof input.values.project === 'string'
    ? { ...found, scope: input.values.project }
    : found;
};

const scopeRun = async (
  dependencies: KnowledgeBaseDependencies,
  [kbRoot = '']: readonly string[],
  input: ParsedInput,
) => {
  const fileSystem = dependencies.fileSystem ?? nodeFileSystem;
  const found = await projectScopeFor(dependencies, input);
  return {
    ...found,
    exists: await fileSystem.exists(`${kbRoot.replace(/\/$/u, '')}/${found.scope}`),
    kbRoot,
  };
};

const sessionIdOf = (input: ParsedInput): { sessionId?: string } => {
  const value = input.values['session-id'];
  return typeof value === 'string' && value ? { sessionId: value } : {};
};

const narrowRun = async (
  dependencies: KnowledgeBaseDependencies,
  kbRoot: string,
  query: string,
  input: ParsedInput,
) => {
  const fileSystem = dependencies.fileSystem ?? nodeFileSystem;
  const project = (await projectScopeFor(dependencies, input)).scope;
  const { receipt, shown } = await narrowConcepts(fileSystem, {
    kbRoot,
    matches: await dependencies.search(fileSystem, kbRoot, query),
    query,
    scopes: project === 'shared' ? ['shared'] : [project, 'shared'],
  });
  await dependencies.telemetry?.search(kbRoot, {
    orderedHits: conceptAccessHits(shown),
    query,
    ...sessionIdOf(input),
  });
  return receipt;
};

const relatedRun = async (
  dependencies: KnowledgeBaseDependencies,
  kbRoot: string,
  query: string,
  input: ParsedInput,
) => {
  const fileSystem = dependencies.fileSystem ?? nodeFileSystem;
  const [concepts, kbInfo] = await Promise.all([
    dependencies.search(fileSystem, kbRoot, query),
    buildKbInfo(fileSystem, kbRoot),
  ]);
  await dependencies.telemetry?.search(kbRoot, {
    orderedHits: conceptAccessHits(concepts),
    query,
    ...sessionIdOf(input),
  });
  return { concepts, kbInfo };
};

const searchBody = (
  dependencies: KnowledgeBaseDependencies,
  related: boolean,
): CommandBody<unknown> =>
  kbBody(
    related
      ? 'Return the concepts related to a query together with the KB info.'
      : 'Search the private KB: at most three concepts from the project scope and shared, each with a highlight.',
    '<kb-root> <query...>',
    [2, Number.POSITIVE_INFINITY],
    related ? prettyJson : (data) => renderNarrow(data as NarrowReceipt),
    ([kbRoot = '', ...words], input) =>
      (related ? relatedRun : narrowRun)(dependencies, kbRoot, queryOf(words), input),
    related ? sessionIdSearchOption : projectOption,
  );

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
      ...fileCommands(),
      capture: kbBody(
        'Judge and capture one OKF concept, then refresh navigation indexes.',
        '<kb-root> <relative-path> <metadata-json> <body> <evidence>',
        [5, 5],
        compactJson,
        (values, input) => captureRun(dependencies, values, input),
        projectOption,
      ),
      'concept-index': kbBody(
        'Print the index path of one KB concept path.',
        '<concept-path>',
        [1, 1],
        plainText,
        (values) => conceptIndexRun(values),
      ),
      'distill-plan': kbBody(
        'Print the lesson material and the method for distilling one completed plan; writes nothing.',
        '<plan-path>',
        [1, 1],
        plainText,
        (values) => distillPlanRun(dependencies, values),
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
        (values, input) => reconcileRun(dependencies, values, input),
        projectOption,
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
      scope: kbBody(
        'Print the project scope for the working directory: the project root path with dashes.',
        '<kb-root>',
        [1, 1],
        prettyJson,
        (values, input) => scopeRun(dependencies, values, input),
        projectOption,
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
    defaultCommand: 'find',
    script: 'scripts/knowledge-base/index.ts',
    summary:
      'Code and context retrieval: find, open, list, inspect, edit, write, move and verify files; search, read, capture and reconcile private knowledge. Plain text by default; --format json prints the envelope.',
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
