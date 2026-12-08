import { describe, expect, test } from 'bun:test';
import type { FileSystem } from '../../../utils/filesystem.js';
import {
  readSnapshot,
  SnapshotError,
  snapshotPathFor,
  snapshotRootFor,
  writeSnapshot,
} from '../../../utils/quality-engine/snapshots.js';

const memory = () => {
  const files = new Map<string, string>();
  const fileSystem: FileSystem = {
    exists: async (path) => files.has(path),
    mkdir: async () => undefined,
    readFile: async (path) => {
      const text = files.get(path);
      if (text === undefined) {
        throw new Error('ENOENT');
      }
      return text;
    },
    rm: async () => undefined,
    writeFile: async (path, content) => {
      files.set(path, content);
    },
  };
  return { fileSystem, files };
};

const sha = (text: string): string => `sha-${text}`;

describe('snapshot store', () => {
  test('lives in a .snapshots folder inside the agents root, one file per hash', () => {
    expect(snapshotRootFor('/agents')).toBe('/agents/.snapshots');
    expect(snapshotPathFor('/agents/.snapshots', 'abc')).toBe('/agents/.snapshots/abc.snapshot.md');
  });

  test('writes under the text hash and reads the same bytes back', async () => {
    const { fileSystem, files } = memory();
    const hash = await writeSnapshot(fileSystem, '/s', 'body', sha);
    expect(hash).toBe('sha-body');
    expect([...files.keys()]).toEqual(['/s/sha-body.snapshot.md']);
    expect(await readSnapshot(fileSystem, '/s', hash, sha)).toBe('body');
    await writeSnapshot(fileSystem, '/s', 'body', sha);
    expect(files.size).toBe(1);
  });

  test('a missing snapshot is an error and never an empty baseline', async () => {
    const { fileSystem } = memory();
    await expect(readSnapshot(fileSystem, '/s', 'sha-none', sha)).rejects.toThrow(
      new SnapshotError('The snapshot is missing: /s/sha-none.snapshot.md'),
    );
  });

  test('a snapshot whose text no longer matches its hash is refused', async () => {
    const { fileSystem, files } = memory();
    files.set('/s/sha-body.snapshot.md', 'edited');
    await expect(readSnapshot(fileSystem, '/s', 'sha-body', sha)).rejects.toThrow(
      'The snapshot does not match its hash: /s/sha-body.snapshot.md',
    );
  });
});
