import type { TaskLogFileSystem } from './filesystem.js';

interface LedgerCandidate {
  readonly modifiedAt: number;
  readonly path: string;
}

/** The depth cap of the auto-resolution walk; a real task ledger never nests deeper than this. */
export const LEDGER_SCAN_DEPTH = 4;

const childPath = (directory: string, name: string): string =>
  `${directory.replace(/\/+$/u, '')}/${name}`;

const isLedgerFile = (name: string): boolean =>
  name.startsWith('RUN-STATE-') && name.endsWith('.md');

const recordCandidate = async (
  fileSystem: Pick<TaskLogFileSystem, 'modifiedAt'>,
  path: string,
  found: LedgerCandidate[],
): Promise<void> => {
  found.push({ modifiedAt: await fileSystem.modifiedAt(path), path });
};

const collectIn = async (
  fileSystem: Pick<TaskLogFileSystem, 'modifiedAt' | 'readdir'>,
  directory: string,
  depth: number,
  found: LedgerCandidate[],
): Promise<void> => {
  const entries = (await fileSystem.readdir?.(directory, { withFileTypes: true })) ?? [];
  for (const entry of entries) {
    const child = childPath(directory, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0) {
        await collectIn(fileSystem, child, depth - 1, found);
      }
    } else if (isLedgerFile(entry.name)) {
      await recordCandidate(fileSystem, child, found);
    }
  }
};

/**
 * Resolves the active ledger by walking the workspace for any `RUN-STATE-*.md` file, because a
 * real task ledger is named for its task slug rather than for the folder that holds it, and the
 * task folder is often one level below the workspace root. Several ledgers resolve to the most
 * recently modified one.
 */
export const activeLedgerFor = async (
  fileSystem: Pick<TaskLogFileSystem, 'modifiedAt' | 'readdir'>,
  agentsRoot: string,
  workspace: string,
  depth: number = LEDGER_SCAN_DEPTH,
): Promise<string> => {
  const workspaceRoot = `${agentsRoot}/plans/${workspace}`;
  const found: LedgerCandidate[] = [];
  await collectIn(fileSystem, workspaceRoot, depth, found);
  const newest = found.sort((left, right) => right.modifiedAt - left.modifiedAt)[0];
  if (newest === undefined) {
    throw new Error(`No ledger exists under ${workspaceRoot}; pass a ledger path or run init.`);
  }
  return newest.path;
};
