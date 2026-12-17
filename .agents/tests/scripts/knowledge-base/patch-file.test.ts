import { describe, expect, test } from 'bun:test';
import { applyPatchFile } from '../../../scripts/knowledge-base/patch-file.js';
import type { FileSystem } from '../../../utils/filesystem.js';
import type { PatchFileRequest } from '../../../utils/knowledge-base/patch-file/index.js';

/**
 * Behavior matrix for applyPatchFile, the one function behind `knowledge-base edit` and `write`.
 *
 * The production change each test must catch: a function that writes on a failed edit, that skips
 * the read-back verification, or that returns a receipt which does not match what was written.
 */

const target = '/work/notes.txt';
const source = 'alpha\nbeta\ngamma\n';
const replaced = 'alpha\nBETA\ngamma\n';
const betaToUpper: PatchFileRequest = { edits: [{ new: 'BETA', old: 'beta' }], file: target };

const failureOf = async (promise: Promise<unknown>): Promise<Error> =>
  promise.then(
    () => new Error('expected a failure'),
    (error: unknown) => error as Error,
  );

const makeFileSystem = (
  files: Readonly<Record<string, string>>,
  sink?: { writes: string[] },
  ignoreWrites = false,
): FileSystem => {
  const store = new Map(Object.entries(files));
  return {
    exists: async (path) => store.has(path),
    mkdir: async () => undefined,
    readFile: async (path) => store.get(path) ?? '',
    rm: async () => undefined,
    writeFile: async (path, content) => {
      sink?.writes.push(`${path}\n${content}`);
      if (!ignoreWrites) {
        store.set(path, content);
      }
    },
  };
};

describe('applyPatchFile', () => {
  test('applies one edit, writes the file, and verifies the read-back', async () => {
    const sink = { writes: [] as string[] };
    const receipt = await applyPatchFile(betaToUpper, {
      fileSystem: makeFileSystem({ [target]: source }, sink),
    });
    expect(receipt).toEqual({
      created: false,
      edits: [
        {
          endLine: 2,
          newBytes: 4,
          occurrence: 1,
          occurrences: 1,
          oldBytes: 4,
          pass: 'exact',
          score: 1,
          startLine: 2,
        },
      ],
      file: target,
      status: 'applied',
      verification: { linesAfter: 4, linesBefore: 4, readBack: 'match' },
    });
    expect(sink.writes).toEqual([`${target}\n${replaced}`]);
  });

  test('refuses an ambiguous block and writes nothing', async () => {
    const sink = { writes: [] as string[] };
    const error = await failureOf(
      applyPatchFile(
        { edits: [{ new: 'x', old: 'dup' }], file: target },
        { fileSystem: makeFileSystem({ [target]: 'dup\nalpha\ndup\n' }, sink) },
      ),
    );
    expect(error.message).toContain('occurs 2 times on lines 1, 3');
    expect(sink.writes).toEqual([]);
  });

  test('applies a chosen occurrence named in the request', async () => {
    const sink = { writes: [] as string[] };
    const receipt = await applyPatchFile(
      { edits: [{ new: 'x', occurrence: 2, old: 'dup' }], file: target },
      { fileSystem: makeFileSystem({ [target]: 'dup\nalpha\ndup\n' }, sink) },
    );
    expect(sink.writes).toEqual([`${target}\ndup\nalpha\nx\n`]);
    expect(receipt.edits[0]?.occurrence).toBe(2);
  });

  test('refuses a block found nowhere and writes nothing', async () => {
    const sink = { writes: [] as string[] };
    const error = await failureOf(
      applyPatchFile(
        { edits: [{ new: 'x', old: 'delta' }], file: target },
        { fileSystem: makeFileSystem({ [target]: source }, sink) },
      ),
    );
    expect(error.message).toContain('was not found');
    expect(sink.writes).toEqual([]);
  });
});

describe('applyPatchFile refusals and creation', () => {
  test('refuses a protected .agents configuration file and writes nothing', async () => {
    const sink = { writes: [] as string[] };
    const error = await failureOf(
      applyPatchFile(
        { edits: [{ new: 'x', old: '{}' }], file: '/repo/.agents/package.json' },
        { fileSystem: makeFileSystem({ '/repo/.agents/package.json': '{}' }, sink) },
      ),
    );
    expect(error.message).toContain('Refusing to patch protected');
    expect(sink.writes).toEqual([]);
  });

  test('allows a file that merely sits under an .agents folder', async () => {
    const sink = { writes: [] as string[] };
    const receipt = await applyPatchFile(
      { edits: [{ new: 'b', old: 'a' }], file: '/repo/.agents/notes.md' },
      { fileSystem: makeFileSystem({ '/repo/.agents/notes.md': 'a' }, sink) },
    );
    expect(receipt.status).toBe('applied');
  });

  test('creates a missing target from a seeding edit and verifies the read-back', async () => {
    const sink = { writes: [] as string[] };
    const receipt = await applyPatchFile(
      { edits: [{ new: 'seeded\n', old: '' }], file: target },
      { fileSystem: makeFileSystem({}, sink) },
    );
    expect(receipt).toEqual({
      created: true,
      edits: [
        {
          endLine: 1,
          newBytes: 7,
          occurrence: 1,
          occurrences: 1,
          oldBytes: 0,
          pass: 'exact',
          score: 1,
          startLine: 1,
        },
      ],
      file: target,
      status: 'applied',
      verification: { linesAfter: 2, linesBefore: 1, readBack: 'match' },
    });
    expect(sink.writes).toEqual([`${target}\nseeded\n`]);
  });

  test('refuses a real edit against a missing target and writes nothing', async () => {
    const sink = { writes: [] as string[] };
    const error = await failureOf(
      applyPatchFile(
        { edits: [{ new: 'x', old: 'beta' }], file: target },
        { fileSystem: makeFileSystem({}, sink) },
      ),
    );
    expect(error.message).toContain('the target file is empty');
    expect(sink.writes).toEqual([]);
  });

  test('fails when the read-back does not match the written content', async () => {
    const error = await failureOf(
      applyPatchFile(betaToUpper, {
        fileSystem: makeFileSystem({ [target]: source }, undefined, true),
      }),
    );
    expect(error.message).toContain('Read-back verification failed');
    expect(
      (error as Error & { data: { verification: { readBack: string } } }).data.verification
        .readBack,
    ).toBe('mismatch');
  });
});
