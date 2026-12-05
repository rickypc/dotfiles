import type { FileSystem } from '../../../utils/filesystem.js';

type Memory = Pick<FileSystem, 'exists' | 'readFile' | 'writeFile'> & {
  readonly readdir: NonNullable<FileSystem['readdir']>;
};

export interface MemoryFileSystem {
  readonly fileSystem: Memory;
  readonly files: Map<string, string>;
}

export const memoryFileSystem = (initial: Record<string, string>): MemoryFileSystem => {
  const files = new Map(Object.entries(initial));
  const fileSystem: Memory = {
    exists: async (path) => files.has(path),
    readdir: async (path) => {
      const prefix = `${path}/`;
      const names = new Set(
        [...files.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => key.slice(prefix.length).split('/')[0] as string),
      );
      if (names.size === 0) {
        throw new Error(`ENOENT: ${path}`);
      }
      return [...names].map((name) => ({ isDirectory: () => !name.includes('.'), name }));
    },
    readFile: async (path) => {
      const text = files.get(path);
      if (text === undefined) {
        throw new Error(`ENOENT: ${path}`);
      }
      return text;
    },
    writeFile: async (path, content) => {
      files.set(path, content);
    },
  };
  return { fileSystem, files };
};
