import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import { applyPatchFile } from '../../../scripts/knowledge-base/patch-file.js';
import type { FileSystem } from '../../../utils/filesystem.js';

const target = '/work/notes.txt';
const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const makeFileSystem = (
  initial: string,
): { fileSystem: FileSystem; store: Map<string, string> } => {
  const store = new Map([[target, initial]]);
  return {
    fileSystem: {
      exists: async (path) => store.has(path),
      mkdir: async () => undefined,
      readFile: async (path) => store.get(path) ?? '',
      rm: async () => undefined,
      writeFile: async (path, content) => {
        store.set(path, content);
      },
    },
    store,
  };
};
describe('applyPatchFile properties', () => {
  test('an edit whose old equals new leaves the content unchanged', async () => {
    await fc.assert(
      fc.asyncProperty(word, word, async (token, rest) => {
        const line = `UNIQUE-${token} ${rest}\n`;
        const { fileSystem, store } = makeFileSystem(line);
        await applyPatchFile(
          { edits: [{ new: `UNIQUE-${token}`, old: `UNIQUE-${token}` }], file: target },
          { fileSystem },
        );
        expect(store.get(target)).toBe(line);
      }),
    );
  });
  test('an exact edit then its reverse restores the content', async () => {
    await fc.assert(
      fc.asyncProperty(word, word, async (head, tail) => {
        const original = `${head}-start\nmiddle\n${tail}-end\n`;
        const { fileSystem, store } = makeFileSystem(original);
        await applyPatchFile(
          { edits: [{ new: 'CHANGED', old: 'middle' }], file: target },
          { fileSystem },
        );
        await applyPatchFile(
          { edits: [{ new: 'middle', old: 'CHANGED' }], file: target },
          { fileSystem },
        );
        expect(store.get(target)).toBe(original);
      }),
    );
  });
  test('a failed match leaves the file unchanged', async () => {
    await fc.assert(
      fc.asyncProperty(word, async (token) => {
        const { fileSystem, store } = makeFileSystem(`${token}\n`);
        await applyPatchFile(
          { edits: [{ new: 'x', old: 'QQQQ-not-present-QQQQ' }], file: target },
          { fileSystem },
        ).catch(() => undefined);
        expect(store.get(target)).toBe(`${token}\n`);
      }),
    );
  });
});
