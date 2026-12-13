import { basename, resolve } from 'node:path';

import type { TaskLogFileSystem } from './filesystem.js';

const ARCHIVE_LIMIT = 200;

export interface ArchiveReceipt {
  readonly archivePath: string;
  readonly sourcePath: string;
  readonly status: 'moved' | 'previewed';
}

const archiveDirectoryFor = (archiveRoot: string, label: string): string =>
  `${resolve(archiveRoot)}/_stale-${label}`;

const destinationFor = async (
  fileSystem: TaskLogFileSystem,
  archiveDirectory: string,
  sourcePath: string,
): Promise<string> => {
  const base = basename(sourcePath);
  for (let suffix = 0; suffix <= ARCHIVE_LIMIT; suffix += 1) {
    const candidate =
      suffix === 0 ? `${archiveDirectory}/${base}` : `${archiveDirectory}/${base}.${suffix}`;
    if (!(await fileSystem.exists(candidate))) {
      return candidate;
    }
  }
  throw new Error(`Archive destination collision limit reached in ${archiveDirectory}.`);
};

/**
 * Moves one superseded generation into its `_stale-*` archive. Nothing is ever deleted: the
 * destination is collision-safe, so every earlier state stays re-examinable.
 */
export const archiveSuperseded = async (
  fileSystem: TaskLogFileSystem,
  sourcePath: string,
  archiveRoot: string,
  options: { readonly write: boolean } = { write: false },
): Promise<ArchiveReceipt> => {
  if (!sourcePath.startsWith('/')) {
    throw new Error(`The archive source must be an absolute path: ${sourcePath}`);
  }
  if (!(await fileSystem.exists(sourcePath))) {
    throw new Error(`Cannot archive a missing source: ${sourcePath}`);
  }
  const label = basename(sourcePath).replace(/\./gu, '-');
  const archiveDirectory = archiveDirectoryFor(archiveRoot, label);
  const archivePath = await destinationFor(fileSystem, archiveDirectory, sourcePath);
  if (!options.write) {
    return { archivePath, sourcePath, status: 'previewed' };
  }
  await fileSystem.mkdir(archiveDirectory, { recursive: true });
  await fileSystem.rename(sourcePath, archivePath);
  return { archivePath, sourcePath, status: 'moved' };
};
