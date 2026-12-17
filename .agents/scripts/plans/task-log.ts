import { resolve } from 'node:path';

import type {
  CommandBody,
  CommandDeclaration,
  OptionDeclaration,
} from '../../utils/cli/declaration.js';
import { CliError } from '../../utils/cli/errors.js';
import { EXIT_CODES } from '../../utils/cli/exit-codes.js';
import { runMain } from '../../utils/cli/index.js';
import { optionSet } from '../../utils/cli/options.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import {
  activeLedgerFor,
  archiveSuperseded,
  assembleHandoff,
  initLedger,
  ledgerFileNameFor,
  nodeTaskLogFileSystem,
  pairPayload,
  sweepStaleArtifacts,
  taskFolderFor,
  verifyLedger,
  workspaceSlugFor,
} from '../../utils/plans/task-log/index.js';

export type TaskLogData =
  | {
      readonly kind: 'init';
      readonly ledgerPath: string;
      readonly status: 'created';
      readonly taskFolder: string;
    }
  | {
      readonly kind: 'verify';
      readonly ledgerExists: boolean;
      readonly ledgerPath: string;
      readonly missing: readonly string[];
      readonly recoveryRecipe: readonly string[];
      readonly status: 'verified' | 'unverified';
    }
  | {
      readonly kind: 'pair';
      readonly payloadBytes: number;
      readonly payloadPath: string;
      readonly roundTrip: boolean;
    }
  | {
      readonly kind: 'stale';
      readonly staleArtifacts: readonly string[];
      readonly staleCount: number;
      readonly sweptCount: number;
    }
  | {
      readonly kind: 'archive';
      readonly archivePath: string;
      readonly sourcePath: string;
      readonly status: 'moved' | 'previewed';
    }
  | { readonly kind: 'handoff'; readonly lessonCount: number; readonly outputPath: string };

const taskLogOptions: Readonly<Record<string, OptionDeclaration>> = {
  ...optionSet(['check', 'dry-run', 'write']),
  workspace: {
    description: 'Workspace slug that owns the ledger; defaults to the current directory.',
    type: 'string',
  },
};

const ledgerTargetFor = async (
  agentsRoot: string,
  workspace: string,
  positional: string | undefined,
): Promise<string> => {
  if (positional === undefined || positional === '') {
    return activeLedgerFor(nodeTaskLogFileSystem, agentsRoot, workspace);
  }
  if (positional.endsWith('.md')) {
    return resolve(positional);
  }
  return resolve(taskFolderFor(agentsRoot, workspace, positional), ledgerFileNameFor(positional));
};

const requireAgentsRoot = (agentsRoot: string | undefined): string => {
  if (agentsRoot === undefined) {
    throw new UsageError('A task-log verb requires --agents-root or a resolved runtime.');
  }
  return agentsRoot;
};

const text = (data: TaskLogData): string => {
  switch (data.kind) {
    case 'init':
      return `ledger: ${data.ledgerPath}\ntask-folder: ${data.taskFolder}\nstatus: ${data.status}`;
    case 'verify':
      return [
        `ledger: ${data.ledgerPath}`,
        `ledger-exists: ${data.ledgerExists}`,
        `recovery-verified: ${data.status === 'verified'}`,
        ...data.recoveryRecipe.map((command) => `  $ ${command}`),
        ...data.missing.map((path) => `missing: ${path}`),
      ].join('\n');
    case 'pair':
      return `payload: ${data.payloadPath}\nbytes: ${data.payloadBytes}\nround-trip: ${data.roundTrip}`;
    case 'stale':
      return `swept: ${data.sweptCount}\nstale: ${data.staleCount}\n${data.staleArtifacts.join('\n')}`;
    case 'archive':
      return `source: ${data.sourcePath}\narchive: ${data.archivePath}\nstatus: ${data.status}`;
    case 'handoff':
      return `handoff: ${data.outputPath}\nlessons: ${data.lessonCount}`;
    default:
      return 'No task-log report is available.';
  }
};

const workspaceOf = (
  values: Readonly<Record<string, boolean | readonly (boolean | string)[] | string | undefined>>,
): string => {
  const raw = values.workspace;
  return workspaceSlugFor(typeof raw === 'string' && raw.trim() ? raw.trim() : process.cwd());
};

/** The depth cap of the auto-resolution walk; a real task ledger never nests deeper than this. */
const initBody: CommandBody<TaskLogData> = {
  arity: [1, 1],
  options: taskLogOptions,
  positionals: '<task-slug>',
  renderText: text,
  run: async (input) => {
    const agentsRoot = requireAgentsRoot(input.agentsRoot);
    const receipt = await initLedger({
      agentsRoot,
      fileSystem: nodeTaskLogFileSystem,
      taskSlug: input.positionals[0] ?? '',
      workspaceSlug: workspaceOf(input.values),
    });
    return { kind: 'init', ...receipt };
  },
  summary: 'Create the ledger scaffold with its mandatory resume header.',
};

const verifyBody: CommandBody<TaskLogData> = {
  arity: [0, 1],
  options: taskLogOptions,
  positionals: '[<ledger-path-or-task-slug>]',
  renderText: text,
  run: async (input) => {
    const agentsRoot = requireAgentsRoot(input.agentsRoot);
    const workspace = workspaceOf(input.values);
    const ledgerPath = await ledgerTargetFor(agentsRoot, workspace, input.positionals[0]);
    const receipt = await verifyLedger(nodeTaskLogFileSystem, ledgerPath);
    return {
      kind: 'verify',
      ledgerExists: receipt.ledgerExists,
      ledgerPath: receipt.ledgerPath,
      missing: receipt.locations.filter(({ exists }) => !exists).map(({ path }) => path),
      recoveryRecipe: receipt.recoveryRecipe,
      status: receipt.status,
    };
  },
  summary: 'Walk referenced paths and print the recovery recipe.',
};

const pairBody: CommandBody<TaskLogData> = {
  arity: [2, 2],
  options: taskLogOptions,
  positionals: '<artifact> <payload>',
  renderText: text,
  run: async (input) => {
    const receipt = await pairPayload(
      nodeTaskLogFileSystem,
      resolve(input.positionals[0] ?? ''),
      input.positionals[1] ?? '',
    );
    return {
      kind: 'pair',
      payloadBytes: receipt.payloadBytes,
      payloadPath: receipt.payloadPath,
      roundTrip: receipt.roundTrip,
    };
  },
  summary: 'Write the payload beside the artifact at creation time.',
};

const staleBody: CommandBody<TaskLogData> = {
  arity: [2, 2],
  options: taskLogOptions,
  positionals: '<generator> <artifact-dir>',
  renderText: text,
  run: async (input) => {
    const receipt = await sweepStaleArtifacts(
      nodeTaskLogFileSystem,
      resolve(input.positionals[0] ?? ''),
      resolve(input.positionals[1] ?? ''),
    );
    const staleArtifacts = receipt.staleArtifacts.map(({ artifactPath }) => artifactPath);
    if (input.values.check === true && receipt.staleCount > 0) {
      throw new CliError(
        `stale-review: ${receipt.staleCount} artifact(s) predate the generator.`,
        EXIT_CODES.failure,
        {
          kind: 'stale',
          staleArtifacts,
          staleCount: receipt.staleCount,
          sweptCount: receipt.sweptCount,
        },
      );
    }
    return {
      kind: 'stale',
      staleArtifacts,
      staleCount: receipt.staleCount,
      sweptCount: receipt.sweptCount,
    };
  },
  summary: 'Report artifacts whose payload predates the generator.',
};

const archiveBody: CommandBody<TaskLogData> = {
  arity: [2, 2],
  options: taskLogOptions,
  positionals: '<source> <archive-root>',
  renderText: text,
  run: async (input) => {
    const receipt = await archiveSuperseded(
      nodeTaskLogFileSystem,
      resolve(input.positionals[0] ?? ''),
      resolve(input.positionals[1] ?? ''),
      { write: input.values.write === true },
    );
    return { kind: 'archive', ...receipt };
  },
  summary: 'Move one superseded generation into its _stale-* archive.',
};

const handoffBody: CommandBody<TaskLogData> = {
  arity: [2, 2],
  options: taskLogOptions,
  positionals: '<ledger> <output>',
  renderText: text,
  run: async (input) => {
    const receipt = await assembleHandoff(
      nodeTaskLogFileSystem,
      resolve(input.positionals[0] ?? ''),
      resolve(input.positionals[1] ?? ''),
    );
    return { kind: 'handoff', lessonCount: receipt.lessonCount, outputPath: receipt.outputPath };
  },
  summary: 'Assemble the self-contained tangent handoff prompt.',
};

export const command: CommandDeclaration<TaskLogData> = {
  commands: {
    archive: archiveBody,
    handoff: handoffBody,
    init: initBody,
    pair: pairBody,
    stale: staleBody,
    verify: verifyBody,
  },
  script: 'scripts/plans/task-log.ts',
  summary:
    'Own the pre-/aidp in-flight ledger: scaffold, verify, pair payloads, sweep staleness, archive, and hand off.',
};

void runMain(command, import.meta.main);
