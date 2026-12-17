import { CliError } from '../../utils/cli/errors.js';
import type { FileSystem } from '../../utils/filesystem.js';
import { readText, writeText } from '../../utils/filesystem.js';
import {
  applyEdits,
  type BlockEditReceipt,
  countLines,
  diffMatchPatchMatcher,
  type PatchFileRequest,
} from '../../utils/knowledge-base/patch-file/index.js';
import { protectedAgentsConfigPaths } from '../../utils/validate/immutable-agents-config.js';
/** The injectable boundary, so a test never touches the real filesystem. */
export interface PatchFileDependencies {
  readonly fileSystem: FileSystem;
}

/** The command's data: one receipt per edit plus the file-level verification result. */
export interface PatchFileReceipt {
  readonly created: boolean;
  readonly edits: readonly BlockEditReceipt[];
  readonly file: string;
  readonly status: 'applied';
  readonly verification: PatchVerification;
}

/** What the read-back proved about the written file. */
export interface PatchVerification {
  readonly linesAfter: number;
  readonly linesBefore: number;
  readonly readBack: 'match' | 'mismatch';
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
 * edit - applies every edit, writes the result, and verifies the written
 * file by reading it back. A failing edit, an ambiguous block, or a read-back mismatch throws
 * before or after the single write - never a partial write.
 */
export const applyPatchFile = async (
  request: PatchFileRequest,
  dependencies: PatchFileDependencies,
): Promise<PatchFileReceipt> => {
  assertEditableTarget(request.file);
  const created = !(await dependencies.fileSystem.exists(request.file));
  const original = created ? '' : await readText(dependencies.fileSystem, request.file);
  const applied = applyEdits(original, request.edits, diffMatchPatchMatcher());
  const linesBefore = countLines(original);
  const linesAfter = countLines(applied.content);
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
