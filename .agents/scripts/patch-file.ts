import { tmpdir } from 'node:os';
import type { CommandBody, CommandDeclaration } from '../utils/cli/declaration.js';
import { CliError } from '../utils/cli/errors.js';
import { runMain } from '../utils/cli/index.js';
import { optionSet } from '../utils/cli/options.js';
import { isTemporaryRequestPath } from '../utils/cli/request-path.js';
import { UsageError } from '../utils/cli/usage-error.js';
import type { FileSystem } from '../utils/filesystem.js';
import { nodeFileSystem, readText, writeText } from '../utils/filesystem.js';
import { protectedAgentsConfigPaths } from '../utils/immutable-agents-config.js';
import {
  applyEdits,
  type BlockEditReceipt,
  countLines,
  diffMatchPatchMatcher,
  type PatchFileRequest,
  parsePatchFileRequest,
} from '../utils/patch-file/index.js';

/** The injectable boundaries, so a test never touches the real filesystem or temp directory. */
export interface PatchFileDependencies {
  readonly fileSystem: FileSystem;
  readonly readRequest: (path: string) => Promise<string>;
  readonly temporaryDirectory: string;
}

/** The command's data: one receipt per edit plus the file-level verification result. */
export interface PatchFileReceipt {
  readonly created: boolean;
  readonly edits: readonly BlockEditReceipt[];
  readonly file: string;
  readonly status: 'applied' | 'planned';
  readonly verification: PatchVerification;
}

/** What the read-back proved about the written file. */
export interface PatchVerification {
  readonly linesAfter: number;
  readonly linesBefore: number;
  readonly readBack: 'match' | 'mismatch' | 'skipped';
}

const protectedNames = protectedAgentsConfigPaths as readonly string[];

/** Refuses the protected `.agents` configuration names wherever a runtime root owns the path. */
const assertEditableTarget = (file: string): void => {
  const segments = file.split('/');
  if (!segments.includes('.agents')) {
    return;
  }
  if (protectedNames.includes(segments[segments.length - 1])) {
    throw new CliError(`Refusing to patch protected .agents configuration: ${file}.`);
  }
};

/**
 * Reads the target - a missing target is an empty document the request seeds with an empty-old
 * edit - applies every edit, writes the result unless this is a dry run, and verifies the written
 * file by reading it back. A failing edit, an ambiguous block, or a read-back mismatch throws
 * before or after the single write - never a partial write.
 */
export const applyPatchFile = async (
  request: PatchFileRequest,
  dependencies: PatchFileDependencies,
  options: { readonly dryRun: boolean },
): Promise<PatchFileReceipt> => {
  assertEditableTarget(request.file);
  const created = !(await dependencies.fileSystem.exists(request.file));
  const original = created ? '' : await readText(dependencies.fileSystem, request.file);
  const applied = applyEdits(original, request.edits, diffMatchPatchMatcher());
  const linesBefore = countLines(original);
  const linesAfter = countLines(applied.content);
  if (options.dryRun) {
    return {
      created,
      edits: applied.receipts,
      file: request.file,
      status: 'planned',
      verification: { linesAfter, linesBefore, readBack: 'skipped' },
    };
  }
  await writeText(dependencies.fileSystem, request.file, applied.content);
  const readBack = await readText(dependencies.fileSystem, request.file);
  if (readBack !== applied.content) {
    throw new CliError(`Read-back verification failed for ${request.file}.`, 1, {
      created,
      edits: applied.receipts,
      file: request.file,
      status: 'applied',
      verification: { linesAfter, linesBefore, readBack: 'mismatch' },
    });
  }
  return {
    created,
    edits: applied.receipts,
    file: request.file,
    status: 'applied',
    verification: { linesAfter, linesBefore, readBack: 'match' },
  };
};

const assertTemporaryRequestPath = (requestPath: string, temporaryDirectory: string): void => {
  if (!isTemporaryRequestPath(requestPath, temporaryDirectory)) {
    throw new UsageError(
      'The request path must be an absolute path under the operating-system temporary directory.',
    );
  }
};

const patchFileBody = (dependencies: PatchFileDependencies): CommandBody<PatchFileReceipt> => ({
  arity: [1, 1],
  options: optionSet(['dry-run']),
  positionals: '<absolute-request-json-path-under-os-tempdir>',
  renderText: (data) => JSON.stringify(data, null, 2),
  run: async (input) => {
    const requestPath = input.positionals[0] ?? '';
    assertTemporaryRequestPath(requestPath, dependencies.temporaryDirectory);
    const request = parsePatchFileRequest(await dependencies.readRequest(requestPath));
    return applyPatchFile(request, dependencies, { dryRun: input.values['dry-run'] === true });
  },
  summary:
    'Apply literal block edits to one file, then verify the written file by reading it back.',
});

const defaultDependencies: PatchFileDependencies = {
  fileSystem: nodeFileSystem,
  readRequest: readText.bind(undefined, nodeFileSystem),
  temporaryDirectory: tmpdir(),
};

export const createCommand = (
  overrides: Partial<PatchFileDependencies> = {},
): CommandDeclaration<PatchFileReceipt> => {
  const dependencies = { ...defaultDependencies, ...overrides };
  return {
    commands: { apply: patchFileBody(dependencies) },
    defaultCommand: 'apply',
    script: 'scripts/patch-file.ts',
    summary:
      'Deterministic block edits: exact, then whitespace-normalized, then fuzzy with a fail-closed score; an empty old seeds a missing file and nothing is written unless every edit resolves.',
  };
};

export const command = createCommand();

void runMain(command, import.meta.main);
