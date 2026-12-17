import { rename, stat } from 'node:fs/promises';

import { type FileSystem, nodeFileSystem } from '../../filesystem.js';

/** The file operations the task-log utilities need beyond the shared file-system contract. */
export interface TaskLogFileSystem extends FileSystem {
  readonly modifiedAt: (path: string) => Promise<number>;
  readonly rename: (from: string, to: string) => Promise<void>;
}

export const nodeTaskLogFileSystem: TaskLogFileSystem = {
  ...nodeFileSystem,
  modifiedAt: async (path) => (await stat(path)).mtimeMs,
  rename: async (from, to) => {
    await rename(from, to);
  },
};
