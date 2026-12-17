/**
 * The file verbs of the one wrapper: `edit`, `write` and `move`.
 *
 * `edit` and `write` apply one patch request (exact match, then whitespace-normalized, then fuzzy
 * behind a fail-closed score) and read the written file back byte for byte. `edit` only changes a
 * file that exists and `write` only creates one that does not, so neither can overwrite by mistake.
 * `move` retires a path to the trash and appends one manifest row; nothing is ever deleted.
 */
import { createHash } from 'node:crypto';
import { isTemporaryRequestPath } from '../../utils/cli/request-path.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import { type FileSystem, readText, writeText } from '../../utils/filesystem.js';
import { parseLenientJson } from '../../utils/knowledge-base/lenient-json.js';
import {
  type PatchFileRequest,
  parsePatchFileRequest,
} from '../../utils/knowledge-base/patch-file/index.js';
export interface ChangeData {
  readonly created: boolean;
  readonly edits: number;
  readonly file: string;
  readonly linesAfter: number;
  readonly linesBefore: number;
  readonly readBack: string;
  readonly repairs: readonly string[];
  readonly verb: 'edit' | 'write';
}
export interface FileVerbDependencies {
  readonly appendManifest: (row: string) => Promise<void>;
  readonly apply: (request: PatchFileRequest) => Promise<{
    readonly created: boolean;
    readonly edits: readonly unknown[];
    readonly verification: {
      readonly linesAfter: number;
      readonly linesBefore: number;
      readonly readBack: string;
    };
  }>;
  readonly exists: (path: string) => Promise<boolean>;
  readonly hashFile: (path: string) => Promise<string>;
  readonly moveToTrash: (path: string) => Promise<string>;
  readonly now: () => string;
  readonly readRequest: (path: string) => Promise<string>;
  readonly temporaryDirectory: string;
}
export interface MoveData {
  readonly destination: string;
  readonly reason: string;
  readonly sha256: string;
  readonly source: string;
}
/** Refuses any path that is not inside the approved root, including `..` escapes. */
export const assertUnderRoot = (root: string, path: string): void => {
  const inside = path.startsWith(`${root.replace(/\/$/u, '')}/`);
  if (!inside || path.split('/').includes('..')) {
    throw new UsageError(`The path must be inside the approved root ${root}: ${path}`);
  }
};
/** Applies one patch request as `edit` (the file exists) or `write` (the file is new). */
export const changeFile = async (
  verb: 'edit' | 'write',
  request: {
    readonly readStdin: () => Promise<string>;
    readonly requestPath: string;
    readonly root: string;
  },
  dependencies: FileVerbDependencies,
): Promise<ChangeData> => {
  const fromStdin = request.requestPath === '-';
  if (!fromStdin && !isTemporaryRequestPath(request.requestPath, dependencies.temporaryDirectory)) {
    throw new UsageError(
      `${verb} needs - (the request on stdin) or an absolute request path under the operating-system temporary directory.`,
    );
  }
  const lenient = parseLenientJson(
    fromStdin ? await request.readStdin() : await dependencies.readRequest(request.requestPath),
  );
  const patch = parsePatchFileRequest(JSON.stringify(lenient.value));
  assertUnderRoot(request.root, patch.file);
  const present = await dependencies.exists(patch.file);
  if (verb === 'edit' && !present) {
    throw new UsageError(`edit needs an existing file; use write to create ${patch.file}.`);
  }
  if (verb === 'write' && present) {
    throw new UsageError(`write only creates new files; use edit to change ${patch.file}.`);
  }
  const receipt = await dependencies.apply(patch);
  return {
    created: receipt.created,
    edits: receipt.edits.length,
    file: patch.file,
    linesAfter: receipt.verification.linesAfter,
    linesBefore: receipt.verification.linesBefore,
    readBack: receipt.verification.readBack,
    repairs: lenient.repairs,
    verb,
  };
};
/** Appends one JSON line to a manifest file, creating it and its folder when missing. */
export const createManifestAppender =
  (fileSystem: FileSystem, path: string) =>
  async (row: string): Promise<void> => {
    const existing = (await fileSystem.exists(path)) ? await readText(fileSystem, path) : '';
    await writeText(fileSystem, path, `${existing}${row}\n`);
  };
/** Moves one path inside the root to the trash and records its manifest row. */
export const moveToTrash = async (
  request: { readonly path: string; readonly reason: string; readonly root: string },
  dependencies: FileVerbDependencies,
): Promise<MoveData> => {
  assertUnderRoot(request.root, request.path);
  if (request.reason.trim() === '') {
    throw new UsageError('move needs a reason for the manifest row.');
  }
  if (!(await dependencies.exists(request.path))) {
    throw new UsageError(`move needs an existing path: ${request.path}`);
  }
  const sha256 = await dependencies.hashFile(request.path);
  const destination = await dependencies.moveToTrash(request.path);
  await dependencies.appendManifest(
    JSON.stringify({
      destination,
      movedAt: dependencies.now(),
      reason: request.reason,
      sha256,
      source: request.path,
    }),
  );
  return { destination, reason: request.reason, sha256, source: request.path };
};
export const nowIso = (): string => new Date().toISOString();
/** Binds one patch applier to its dependencies so the verbs see a request-only function. */
export const patchApplier =
  <Dependencies, Receipt>(
    apply: (request: PatchFileRequest, dependencies: Dependencies) => Promise<Receipt>,
    dependencies: Dependencies,
  ) =>
  (request: PatchFileRequest): Promise<Receipt> =>
    apply(request, dependencies);

export const renderChange = (data: ChangeData): string =>
  [
    `status: done (${data.verb})`,
    `file: ${data.file}`,
    `change: ${data.created ? 'created' : 'changed'}, ${data.edits} edit(s), ${data.linesBefore} -> ${data.linesAfter} lines`,
    `read-back: ${data.readBack}`,
    ...(data.repairs.length === 0 ? [] : [`repaired: ${data.repairs.join('; ')}`]),
  ].join('\n');
export const renderMove = (data: MoveData): string =>
  [
    'status: done (move)',
    `source: ${data.source}`,
    `destination: ${data.destination}`,
    `sha256: ${data.sha256}`,
    `reason: ${data.reason}`,
  ].join('\n');
export const sha256Text = (value: string): string =>
  createHash('sha256').update(value).digest('hex');
/** Hashes a file by its bytes (read as latin1, which keeps every byte); a directory is a marker. */
export const createFileHasher =
  (fileSystem: Pick<FileSystem, 'readFile'>) =>
  async (path: string): Promise<string> => {
    try {
      return sha256Text(await fileSystem.readFile(path, 'latin1'));
    } catch {
      return 'not-a-file';
    }
  };
