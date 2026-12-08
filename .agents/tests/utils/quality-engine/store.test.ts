import { describe, expect, mock, test } from 'bun:test';

import * as realPath from 'node:path';
import type { FileSystem } from '../../../utils/filesystem.js';
import * as realFilesystem from '../../../utils/filesystem.js';
import * as realPacket from '../../../utils/quality-engine/packet.js';
import type { EngineEntryInput, EngineLedgerEntry } from '../../../utils/quality-engine/store.js';

interface MemoryFileSystemHarness {
  readonly directories: readonly string[];
  readonly fileSystem: FileSystem;
  readonly files: Map<string, string>;
}

// Boundary doubles: every module the SUT imports is registered, and the file
// system is injected per test instead of touched on disk.
const repoRoot = `${import.meta.dir}/../../..`;

mock.module('node:path', () => realPath);
mock.module(`${repoRoot}/utils/filesystem.js`, () => realFilesystem);
mock.module(`${repoRoot}/utils/quality-engine/packet.js`, () => realPacket);

const { buildEngineEntry, createEngineStore, engineStatePathsFor, parseEngineLedger } =
  await import('../../../utils/quality-engine/store.js');

const createdAt = '2026-01-02T03:04:05.000Z';
const paths = engineStatePathsFor('/agents');

const entryInputFor = (overrides: Partial<EngineEntryInput> = {}): EngineEntryInput => ({
  before: 'before text',
  document: 'skills/x.md',
  kind: 'measure',
  ...overrides,
});

const fixedNow = (): Date => new Date(createdAt);

const ledgerRowFor = (
  id: string,
  overrides: Partial<EngineLedgerEntry> = {},
): EngineLedgerEntry => ({
  afterSha256: null,
  beforeSha256: 'before-hash',
  createdAt,
  document: 'skills/x.md',
  id,
  kind: 'measure',
  measurement: {},
  modelRevision: '',
  readerVersion: '',
  reason: '',
  runtimeBundleSha256: '',
  specSha256: null,
  status: 'recorded',
  ...overrides,
});

const memoryFileSystemFor = (
  entries: Readonly<Record<string, string>> = {},
): MemoryFileSystemHarness => {
  const files = new Map<string, string>(Object.entries(entries));
  const directories: string[] = [];
  const fileSystem: FileSystem = {
    exists: async (path) => files.has(path),
    mkdir: async (path) => {
      directories.push(path);
      return path;
    },
    readdir: async (path) =>
      [...files.keys()]
        .filter((file) => file.startsWith(`${path}/`))
        .filter((file) => !file.slice(path.length + 1).includes('/'))
        .map((file) => ({ isDirectory: () => false, name: file.slice(path.length + 1) })),
    readFile: async (path) => {
      const content = files.get(path);
      if (content === undefined) {
        throw new Error(`ENOENT: no such file or directory, open '${path}'`);
      }
      return content;
    },
    rm: async (path) => {
      files.delete(path);
    },
    writeFile: async (path, content) => {
      files.set(path, content);
    },
  };
  return { directories, fileSystem, files };
};

describe('engineStatePathsFor', () => {
  test('resolves the ledger and snapshot root under the agents root', () => {
    expect(engineStatePathsFor('/agents')).toEqual({
      ledgerPath: '/agents/evals/instruction-engine/ledger.jsonl',
      snapshotRoot: '/agents/evals/instruction-engine/snapshots',
    });
  });

  test('anchors the engine root at the filesystem root for a bare root', () => {
    expect(engineStatePathsFor('/')).toEqual({
      ledgerPath: '/evals/instruction-engine/ledger.jsonl',
      snapshotRoot: '/evals/instruction-engine/snapshots',
    });
  });
});

describe('parseEngineLedger', () => {
  test('parses every nonblank row and skips malformed lines', () => {
    const rows = [ledgerRowFor('row-one'), ledgerRowFor('row-two', { document: 'skills/y.md' })];
    const content = `${JSON.stringify(rows[0])}\n\nnot-json\n${JSON.stringify(rows[1])}\n`;
    expect(parseEngineLedger(content).map((row) => row.id)).toEqual(['row-one', 'row-two']);
  });

  test('returns no rows for blank content', () => {
    expect(parseEngineLedger('\n \n')).toEqual([]);
  });
});

describe('buildEngineEntry', () => {
  test('records an entry and hashes both sides when the after text differs', () => {
    const entry = buildEngineEntry(
      entryInputFor({ after: 'after text', specSha256: 'spec-hash' }),
      createdAt,
      'entry-id',
    );
    expect(entry).toEqual({
      afterSha256: realPacket.fingerprint('after text'),
      beforeSha256: realPacket.fingerprint('before text'),
      createdAt,
      document: 'skills/x.md',
      id: 'entry-id',
      kind: 'measure',
      measurement: {},
      modelRevision: '',
      readerVersion: '',
      reason: '',
      runtimeBundleSha256: '',
      specSha256: 'spec-hash',
      status: 'recorded',
    });
  });

  test('rejects an entry whose after text equals its before text', () => {
    const entry = buildEngineEntry(entryInputFor({ after: 'before text' }), createdAt, 'id');
    expect(entry.status).toBe('rejected');
    expect(entry.afterSha256).toBe(entry.beforeSha256);
  });

  test('leaves the after hash null for a null or absent after text', () => {
    expect(
      buildEngineEntry(entryInputFor({ after: null }), createdAt, 'id').afterSha256,
    ).toBeNull();
    expect(buildEngineEntry(entryInputFor(), createdAt, 'id').afterSha256).toBeNull();
  });

  test('keeps the caller measurement and reason when they are provided', () => {
    const entry = buildEngineEntry(
      entryInputFor({ measurement: { tokens: 4 }, reason: 'why' }),
      createdAt,
      'id',
    );
    expect(entry.measurement).toEqual({ tokens: 4 });
    expect(entry.reason).toBe('why');
  });
});

describe('createEngineStore', () => {
  test('appends both snapshots and the ledger row for a recorded entry', async () => {
    const { directories, fileSystem, files } = memoryFileSystemFor();
    const store = createEngineStore(fileSystem, paths, fixedNow);
    const entry = await store.append(entryInputFor({ after: 'after text' }));

    expect(entry.status).toBe('recorded');
    expect(files.get(`${paths.snapshotRoot}/${entry.id}.before.md`)).toBe('before text');
    expect(files.get(`${paths.snapshotRoot}/${entry.id}.after.md`)).toBe('after text');
    expect(files.get(paths.ledgerPath)).toBe(`${JSON.stringify(entry)}\n`);
    expect(await store.read()).toEqual([entry]);
    expect(new Set(directories)).toEqual(
      new Set([paths.snapshotRoot, '/agents/evals/instruction-engine']),
    );
  });

  test('writes only the ledger row for a rejected entry', async () => {
    const { fileSystem, files } = memoryFileSystemFor();
    const store = createEngineStore(fileSystem, paths, fixedNow);
    const entry = await store.append(entryInputFor({ after: 'before text' }));

    expect(entry.status).toBe('rejected');
    expect([...files.keys()]).toEqual([paths.ledgerPath]);
    expect(files.get(paths.ledgerPath)).toBe(`${JSON.stringify(entry)}\n`);
  });

  test('preserves earlier ledger rows across appends', async () => {
    const { fileSystem, files } = memoryFileSystemFor();
    const store = createEngineStore(fileSystem, paths, fixedNow);
    const first = await store.append(entryInputFor());
    const second = await store.append(entryInputFor({ document: 'skills/y.md' }));

    expect((await store.read()).map((row) => row.id)).toEqual([first.id, second.id]);
    expect(files.get(paths.ledgerPath)).toBe(
      `${JSON.stringify(first)}\n${JSON.stringify(second)}\n`,
    );
  });

  test('reads a seeded ledger and drops its malformed rows', async () => {
    const { fileSystem } = memoryFileSystemFor({
      [paths.ledgerPath]: `${JSON.stringify(ledgerRowFor('seeded'))}\nbroken\n`,
    });
    const store = createEngineStore(fileSystem, paths);

    expect((await store.read()).map((row) => row.id)).toEqual(['seeded']);
  });

  test('returns no rows when the ledger file does not exist', async () => {
    const { fileSystem } = memoryFileSystemFor();
    const store = createEngineStore(fileSystem, paths);

    await expect(store.read()).resolves.toEqual([]);
  });

  test('stamps the entry with the current time by default', async () => {
    const { fileSystem } = memoryFileSystemFor();
    const store = createEngineStore(fileSystem, paths);
    const entry = await store.append(entryInputFor());

    expect(entry.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/u);
  });

  test('exposes the paths it was built with', () => {
    const store = createEngineStore(memoryFileSystemFor().fileSystem, paths);

    expect(store.paths).toBe(paths);
  });

  test('derives a stable entry id from the entry input', async () => {
    const { fileSystem } = memoryFileSystemFor();
    const store = createEngineStore(fileSystem, paths, fixedNow);
    const one = await store.append(entryInputFor({ after: 'after text' }));
    const two = await store.append(entryInputFor({ after: 'other text' }));

    expect(one.id).toHaveLength(32);
    expect(one.id).not.toBe(two.id);
  });
});

test('appendRowText appends one row and supplies a missing newline', async () => {
  const { appendRowText } = await import('../../../utils/quality-engine/store.js');
  expect(appendRowText('', { a: 1 })).toBe('{"a":1}\n');
  expect(appendRowText('{"x":1}\n', { a: 1 })).toBe('{"x":1}\n{"a":1}\n');
  expect(appendRowText('{"x":1}', { a: 1 })).toBe('{"x":1}\n{"a":1}\n');
});
