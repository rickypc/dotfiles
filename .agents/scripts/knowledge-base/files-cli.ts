import { tmpdir } from 'node:os';
import type { CommandBody, ParsedInput } from '../../utils/cli/declaration.js';
import { CliError, errorMessage } from '../../utils/cli/errors.js';
import { isTemporaryRequestPath } from '../../utils/cli/request-path.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import { nodeFileSystem, readText } from '../../utils/filesystem.js';
import {
  condenseKnowledgeBaseEnvelope,
  type KnowledgeBaseCondensedEnvelope,
  type KnowledgeBaseEnvelope,
  knowledgeBaseDiscover,
  knowledgeBaseRead,
  resolveKnowledgeBaseIndex,
} from '../../utils/knowledge-base/index.js';
import {
  inspectKnowledgeBase,
  parseKnowledgeBaseInspectionJsonl,
} from '../../utils/knowledge-base/inspection.js';
import { renderPlain } from '../../utils/knowledge-base/plain.js';
import {
  type KnowledgeBaseTransport,
  probeKnowledgeBaseTransport,
} from '../../utils/knowledge-base/transport.js';
import { bunExecutor, type CommandExecutor } from '../../utils/process.js';
import {
  type ChangeData,
  changeFile,
  createFileHasher,
  createManifestAppender,
  type FileVerbDependencies,
  type MoveData,
  moveToTrash,
  nowIso,
  patchApplier,
  renderChange,
  renderMove,
} from './files.js';
import { applyPatchFile } from './patch-file.js';
import {
  type GateData,
  optionalReader,
  renderGate,
  renderSweep,
  runGate,
  type SweepData,
  type SweepDependencies,
  searchAll,
} from './sweep.js';
import { defaultMoveSourceToTrash, trashRoot } from './trash.js';

/** What the envelope verbs (search, read, inspect) need; the file and sweep verbs add the rest. */
export type EnvelopeDependencies = Pick<
  KnowledgeBaseFileDependencies,
  'executor' | 'probe' | 'read' | 'temporaryDirectory'
>;
export interface KnowledgeBaseCliRequest {
  readonly queries: readonly string[];
  readonly raw?: boolean;
  readonly requestPath?: string;
  readonly root: string;
  readonly target?: string;
  readonly verb: KnowledgeBaseCliVerb;
  readonly verbose?: boolean;
}

export type KnowledgeBaseCliVerb = 'inspect' | 'read' | 'search';

export interface KnowledgeBaseFileDependencies {
  readonly executor: CommandExecutor;
  readonly files: FileVerbDependencies;
  readonly probe: typeof probeKnowledgeBaseTransport;
  readonly read: (path: string) => Promise<string | Buffer>;
  readonly sweep: SweepDependencies;
  readonly temporaryDirectory: string;
}

const errorEnvelope = (
  message: string,
  request: KnowledgeBaseCliRequest,
  transport: KnowledgeBaseTransport | null,
): KnowledgeBaseEnvelope => ({
  attempts: [],
  found: false,
  next: [],
  ok: false,
  query: { index: null, input: request.queries, root: request.root },
  reliability: {
    backend: null,
    caveats: [message],
    fallbackReason: null,
    indexedAt: null,
    note: 'The wrapper rejected the request.',
    refreshed: false,
  },
  results: [],
  source: 'none',
  status: 'error',
  transport: transport?.kind ?? 'none',
  verb: request.verb,
});

const runInspect = async (
  request: KnowledgeBaseCliRequest,
  transport: KnowledgeBaseTransport,
  probeAttempt: Parameters<typeof inspectKnowledgeBase>[3],
  read: (path: string) => Promise<string | Buffer>,
  temporaryDirectory: string,
): Promise<KnowledgeBaseEnvelope> => {
  const requestPath = request.requestPath ?? '';
  if (!isTemporaryRequestPath(requestPath, temporaryDirectory)) {
    throw new Error(
      'inspect requires an absolute JSONL request path under the OS temporary directory.',
    );
  }
  const operations = parseKnowledgeBaseInspectionJsonl(String(await read(requestPath)));
  const resolved = await resolveKnowledgeBaseIndex(transport, request.root);
  if (!resolved.index) {
    return {
      attempts: [resolved.attempt],
      found: false,
      next: [],
      ok: false,
      query: {
        index: null,
        input: operations.map((operation) => operation.operation),
        root: request.root,
      },
      reliability: {
        backend: `codebase-memory-mcp via ${transport.kind}`,
        caveats: [resolved.attempt.detail],
        fallbackReason: null,
        indexedAt: null,
        note: 'No matching project index for the inspection.',
        refreshed: false,
      },
      results: [],
      source: 'none',
      status: 'error',
      transport: transport.kind,
      verb: 'inspect',
    };
  }
  return inspectKnowledgeBase(
    transport,
    { index: resolved.index, root: request.root },
    operations,
    probeAttempt,
  );
};

const dispatch = async (
  request: KnowledgeBaseCliRequest,
  transport: KnowledgeBaseTransport | null,
  probed: Awaited<ReturnType<typeof probeKnowledgeBaseTransport>>,
  dependencies: EnvelopeDependencies,
): Promise<KnowledgeBaseEnvelope> => {
  if (request.verb === 'inspect') {
    if (!transport) {
      throw new Error('Inspection reads require a backend transport.');
    }
    return runInspect(
      request,
      transport,
      probed.attempt,
      dependencies.read,
      dependencies.temporaryDirectory,
    );
  }
  if (request.verb === 'read') {
    return knowledgeBaseRead({
      allowedRoots: [request.root],
      executor: dependencies.executor,
      probe: probed.attempt,
      queries: request.queries,
      readFile: dependencies.read,
      root: request.root,
      target: request.target ?? '',
      transport,
    });
  }
  return knowledgeBaseDiscover({
    allowedRoots: [request.root],
    executor: dependencies.executor,
    probe: probed.attempt,
    query: request.queries[0] ?? '',
    raw: request.raw,
    root: request.root,
    transport,
  });
};

export const executeKnowledgeBase = async (
  request: KnowledgeBaseCliRequest,
  dependencies: EnvelopeDependencies,
): Promise<{ readonly envelope: KnowledgeBaseEnvelope; readonly failed: boolean }> => {
  const probed = await dependencies.probe();
  const transport = probed.transport;
  try {
    const envelope = await dispatch(request, transport, probed, dependencies);
    return { envelope, failed: envelope.status === 'error' };
  } catch (error) {
    return {
      envelope: errorEnvelope(errorMessage(error), request, transport),
      failed: true,
    };
  } finally {
    await transport?.close();
  }
};

const patchDependencies = {
  fileSystem: nodeFileSystem,
  readRequest: readText.bind(undefined, nodeFileSystem),
  temporaryDirectory: tmpdir(),
};
const defaultDependencies: KnowledgeBaseFileDependencies = {
  executor: bunExecutor,
  files: {
    appendManifest: createManifestAppender(nodeFileSystem, `${trashRoot()}/agents-moves.jsonl`),
    apply: patchApplier(applyPatchFile, patchDependencies),
    exists: nodeFileSystem.exists,
    hashFile: createFileHasher(nodeFileSystem),
    moveToTrash: defaultMoveSourceToTrash,
    now: nowIso,
    readRequest: patchDependencies.readRequest,
    temporaryDirectory: tmpdir(),
  },
  probe: probeKnowledgeBaseTransport,
  read: readText.bind(undefined, nodeFileSystem),
  sweep: { executor: bunExecutor, readOptional: optionalReader(nodeFileSystem) },
  temporaryDirectory: tmpdir(),
};

const verbLabel: Record<KnowledgeBaseCliVerb, string> = {
  inspect: 'inspect',
  read: 'open',
  search: 'find',
};
const knowledgeBaseBody = (
  verb: KnowledgeBaseCliVerb,
  summary: string,
  positionals: string,
  arity: readonly [number, number],
  options: CommandBody<unknown>['options'],
  toRequest: (input: ParsedInput) => KnowledgeBaseCliRequest,
  dependencies: KnowledgeBaseFileDependencies,
): CommandBody<unknown> => ({
  arity,
  options,
  positionals,
  renderText: (data) => renderPlain(data as KnowledgeBaseCondensedEnvelope),
  run: async (input) => {
    const request = toRequest(input);
    const { envelope, failed } = await executeKnowledgeBase(request, dependencies);
    const printed = request.verbose === true ? envelope : condenseKnowledgeBaseEnvelope(envelope);
    if (failed) {
      throw new CliError(`knowledge-base ${verbLabel[verb]} failed.`, 1, printed);
    }
    return printed;
  },
  summary,
});

const requireAbsoluteRoot = (root: string): string => {
  if (!root.startsWith('/')) {
    throw new UsageError('The repository root must be an absolute path.');
  }
  return root;
};

const verboseOption = {
  verbose: {
    description: 'Print the full envelope instead of the condensed one.',
    type: 'boolean',
  },
} as const;

const changeCommand = (
  verb: 'edit' | 'write',
  summary: string,
  dependencies: KnowledgeBaseFileDependencies,
): CommandBody<unknown> => ({
  arity: [2, 2],
  positionals: '<absolute-root> <request-json-path-under-os-tempdir | ->',
  renderText: (data) => renderChange(data as ChangeData),
  run: (input, context) =>
    changeFile(
      verb,
      {
        readStdin: context.readStdin,
        requestPath: input.positionals[1] ?? '',
        root: requireAbsoluteRoot(input.positionals[0] ?? ''),
      },
      dependencies.files,
    ),
  summary,
});
const flagsOf = (input: ParsedInput) => (input.values.verbose === true ? { verbose: true } : {});
const listCommand = (dependencies: KnowledgeBaseFileDependencies): CommandBody<unknown> =>
  knowledgeBaseBody(
    'read',
    'List one exact directory, one entry per line.',
    '<absolute-root> <absolute-directory>',
    [2, 2],
    verboseOption,
    (input) => ({
      queries: [],
      root: requireAbsoluteRoot(input.positionals[0] ?? ''),
      target: input.positionals[1] ?? '',
      verb: 'read',
      ...flagsOf(input),
    }),
    dependencies,
  );
const moveCommand = (dependencies: KnowledgeBaseFileDependencies): CommandBody<unknown> => ({
  arity: [3, Number.POSITIVE_INFINITY],
  positionals: '<absolute-root> <absolute-path> <reason...>',
  renderText: (data) => renderMove(data as MoveData),
  run: (input) =>
    moveToTrash(
      {
        path: input.positionals[1] ?? '',
        reason: input.positionals.slice(2).join(' '),
        root: requireAbsoluteRoot(input.positionals[0] ?? ''),
      },
      dependencies.files,
    ),
  summary: 'Move one path to the trash with a manifest row; nothing is deleted.',
});
const searchCommand = (dependencies: KnowledgeBaseFileDependencies): CommandBody<unknown> => {
  const searchBody = knowledgeBaseBody(
    'search',
    'Find code, symbols, call paths, architecture, or literal text under a root.',
    '<absolute-root> <query...>',
    [2, Number.POSITIVE_INFINITY],
    {
      all: {
        description: 'List every literal match under the root as paged compact lines.',
        type: 'boolean',
      },
      page: {
        description: 'With --all, the page of matches to show (100 per page).',
        type: 'string',
      },
      raw: { description: 'Return the raw backend answer.', type: 'boolean' },
      ...verboseOption,
    },
    (input) => {
      const [root = '', ...words] = input.positionals;
      const query = words.join(' ').trim();
      if (!query) {
        throw new UsageError('search needs a non-empty query.');
      }
      return {
        queries: [query],
        root: requireAbsoluteRoot(root),
        verb: 'search',
        ...(input.values.raw === true ? { raw: true } : {}),
        ...flagsOf(input),
      };
    },
    dependencies,
  );
  return {
    ...searchBody,
    renderText: (data) =>
      typeof data === 'object' && data !== null && 'lines' in data
        ? renderSweep(data as SweepData)
        : renderPlain(data as KnowledgeBaseCondensedEnvelope),
    run: (input, context) => {
      if (input.values.all !== true) {
        return searchBody.run(input, context);
      }
      const [root = '', ...words] = input.positionals;
      return searchAll(
        {
          page: Number(input.values.page ?? '1'),
          query: words.join(' ').trim(),
          root: requireAbsoluteRoot(root),
        },
        dependencies.sweep,
      );
    },
  };
};
const verifyCommand = (dependencies: KnowledgeBaseFileDependencies): CommandBody<unknown> => ({
  arity: [1, 1],
  positionals: '<absolute-root>',
  renderText: (data) => renderGate(data as GateData),
  run: async (input) => {
    const data = await runGate(requireAbsoluteRoot(input.positionals[0] ?? ''), dependencies.sweep);
    if (!data.ok) {
      throw new CliError(renderGate(data), 1, data);
    }
    return data;
  },
  summary: 'Run the configured final gate once and report its exit code and output tail.',
});
export const fileCommands = (
  overrides: Partial<KnowledgeBaseFileDependencies> = {},
): Record<string, CommandBody<unknown>> => {
  const dependencies = { ...defaultDependencies, ...overrides };
  return {
    edit: changeCommand(
      'edit',
      'Apply one patch request to an existing file and read it back.',
      dependencies,
    ),
    find: searchCommand(dependencies),
    inspect: knowledgeBaseBody(
      'inspect',
      'Run several independent indexed reads declared in one JSONL request file.',
      '<absolute-root> <absolute-jsonl-request-path-under-os-tempdir>',
      [2, 2],
      verboseOption,
      (input) => ({
        queries: [],
        requestPath: input.positionals[1],
        root: requireAbsoluteRoot(input.positionals[0] ?? ''),
        verb: 'inspect',
        ...flagsOf(input),
      }),
      dependencies,
    ),
    list: listCommand(dependencies),
    move: moveCommand(dependencies),
    open: knowledgeBaseBody(
      'read',
      'Read one file fragment, symbol snippet, URL, PID, or process target.',
      '<absolute-root> <file-or-URL-or-PID-or-process-or-symbol> [query...]',
      [2, Number.POSITIVE_INFINITY],
      verboseOption,
      (input) => {
        const [root = '', target = '', ...queries] = input.positionals;
        if (!target.trim()) {
          throw new UsageError('open needs a non-empty target.');
        }
        return {
          queries,
          root: requireAbsoluteRoot(root),
          target,
          verb: 'read',
          ...flagsOf(input),
        };
      },
      dependencies,
    ),
    verify: verifyCommand(dependencies),
    write: changeCommand(
      'write',
      'Create one new file from a patch request and read it back.',
      dependencies,
    ),
  };
};
