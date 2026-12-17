/**
 * review/changes.ts - collects the change set of a review so the model never runs version control.
 *
 * The default is the uncommitted work: every staged and unstaged tracked change plus every
 * non-ignored untracked file. A named base commit widens it to everything since that commit. The
 * script runs the read-only commands itself and hands back one structured result.
 */
import type { CommandExecutor } from '../../utils/process.js';
export interface ChangeFile {
  readonly diff: string;
  readonly path: string;
}
export interface ChangeRequest {
  readonly from?: string;
  readonly paths: readonly string[];
  readonly root: string;
}
export interface ChangeSet {
  readonly base: string;
  readonly files: readonly ChangeFile[];
  readonly root: string;
  readonly tracked: string;
}
const GIT = 'git';
/** `git diff --no-index` exits 1 when the files differ, which is the expected outcome here. */
const DIFF_OK = new Set([0, 1]);
const failure = (what: string, stderr: string): Error =>
  new Error(`${what} failed: ${stderr.trim() || 'no error text'}`);

/** The change set as plain text: the tracked diff, then each untracked file's diff. */
export const renderChanges = (set: ChangeSet): string =>
  [
    `changes since ${set.base} in ${set.root}: ${set.files.length} untracked file(s)`,
    set.tracked.trimEnd(),
    ...set.files.map((file) => file.diff.trimEnd()),
  ]
    .filter((part) => part !== '')
    .join('\n');

const scopeOf = (paths: readonly string[]): readonly string[] => (paths.length > 0 ? paths : ['.']);

const trackedDiff = async (request: ChangeRequest, executor: CommandExecutor): Promise<string> => {
  const base = request.from ?? 'HEAD';
  const result = await executor({
    args: ['diff', base, '--', ...scopeOf(request.paths)],
    command: GIT,
    cwd: request.root,
  });
  if (result.code !== 0) {
    throw failure(`git diff ${base}`, result.stderr);
  }
  return result.stdout;
};

const untrackedFile = async (
  path: string,
  request: ChangeRequest,
  executor: CommandExecutor,
): Promise<ChangeFile> => {
  const result = await executor({
    args: ['diff', '--no-index', '--', '/dev/null', path],
    command: GIT,
    cwd: request.root,
  });
  if (!DIFF_OK.has(result.code)) {
    throw failure(`git diff of ${path}`, result.stderr);
  }
  return { diff: result.stdout, path };
};

const untrackedPaths = async (
  request: ChangeRequest,
  executor: CommandExecutor,
): Promise<readonly string[]> => {
  const result = await executor({
    args: ['ls-files', '--others', '--exclude-standard', '--', ...scopeOf(request.paths)],
    command: GIT,
    cwd: request.root,
  });
  if (result.code !== 0) {
    throw failure('git ls-files', result.stderr);
  }
  return result.stdout.split('\n').filter((line) => line.trim() !== '');
};

/** Every change in scope, as the tracked diff plus one diff per untracked file. An empty set throws. */
export const collectChanges = async (
  request: ChangeRequest,
  executor: CommandExecutor,
): Promise<ChangeSet> => {
  const tracked = await trackedDiff(request, executor);
  const untracked = await untrackedPaths(request, executor);
  const files = await Promise.all(untracked.map((path) => untrackedFile(path, request, executor)));
  if (tracked.trim() === '' && files.length === 0) {
    throw new Error('The change set is empty; ask the user which base or paths to review.');
  }
  return { base: request.from ?? 'HEAD', files, root: request.root, tracked };
};
