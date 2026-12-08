import { describe, expect, test } from 'bun:test';
import type { FileSystem } from '../../../utils/filesystem.js';
import {
  appendLedgerRow,
  appendRowText,
  LedgerError,
  parseLedgerText,
  readLedgerRows,
  rowIdFor,
  rowSealed,
  sealRow,
} from '../../../utils/quality-engine/ledger.js';

const memory = (initial: Record<string, string> = {}) => {
  const files = new Map(Object.entries(initial));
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

// A stable stand-in for sha256 so every expected id and seal is written out by hand.
const sha = (text: string): string =>
  `h${text.length}-${[...text].reduce((sum, c) => sum + c.charCodeAt(0), 0)}`;

describe('appendRowText', () => {
  test('appends one row and supplies a missing newline', () => {
    expect(appendRowText('', { a: 1 })).toBe('{"a":1}\n');
    expect(appendRowText('{"x":1}\n', { a: 1 })).toBe('{"x":1}\n{"a":1}\n');
    expect(appendRowText('{"x":1}', { a: 1 })).toBe('{"x":1}\n{"a":1}\n');
  });
});

describe('sealRow', () => {
  test('derives the id from the fields alone and seals the id with them', () => {
    const row = sealRow('skill-baseline', { a: 1, b: 2 }, sha);
    expect(row.id).toBe(rowIdFor('skill-baseline', { a: 1, b: 2 }, sha));
    expect(row.id.startsWith('skill-baseline-')).toBe(true);
    expect(rowSealed(row, sha)).toBe(true);
    expect(Object.keys(row)).toEqual(['a', 'b', 'id', 'selfSha256']);
  });

  test('a changed field changes the id and a hand edit breaks the seal', () => {
    const row = sealRow('x', { a: 1 }, sha);
    expect(sealRow('x', { a: 2 }, sha).id).not.toBe(row.id);
    expect(rowSealed({ ...row, id: 'x-other' }, sha)).toBe(false);
    expect(rowSealed({ ...row, a: 9 } as typeof row, sha)).toBe(false);
  });
});

describe('parseLedgerText', () => {
  const good = JSON.stringify(sealRow('x', { a: 1 }, sha));

  test('reads sealed rows in order and skips blank lines', () => {
    expect(parseLedgerText(`${good}\n\n  \n`, 'l.jsonl', sha)).toHaveLength(1);
  });

  test('names the line of invalid JSON, a row with no id, and an unsealed row', () => {
    expect(() => parseLedgerText(`${good}\n{bad`, 'l.jsonl', sha)).toThrow(
      new LedgerError('l.jsonl:2 is not valid JSON.'),
    );
    expect(() => parseLedgerText('[1]', 'l.jsonl', sha)).toThrow(
      'l.jsonl:1 is not a ledger entry with an id.',
    );
    expect(() => parseLedgerText('{"id":" "}', 'l.jsonl', sha)).toThrow(
      'not a ledger entry with an id',
    );
    expect(() => parseLedgerText('{"id":"x-1"}', 'l.jsonl', sha)).toThrow(
      'l.jsonl:1 is not sealed, or it was edited by hand.',
    );
    expect(() => parseLedgerText('{"id":"x-1","selfSha256":"nope"}', 'l.jsonl', sha)).toThrow(
      'not sealed',
    );
  });
});

describe('readLedgerRows and appendLedgerRow', () => {
  test('a missing ledger has no rows', async () => {
    expect(await readLedgerRows(memory().fileSystem, '/l.jsonl', sha)).toEqual([]);
  });

  test('appends sealed rows in order and reads them back', async () => {
    const { fileSystem, files } = memory();
    const first = await appendLedgerRow(fileSystem, '/l.jsonl', 'x', { n: 1 }, sha);
    const second = await appendLedgerRow(fileSystem, '/l.jsonl', 'x', { n: 2 }, sha);
    expect(files.get('/l.jsonl')?.split('\n').filter(Boolean)).toHaveLength(2);
    expect((await readLedgerRows(fileSystem, '/l.jsonl', sha)).map(({ id }) => id)).toEqual([
      first.id,
      second.id,
    ]);
  });

  test('refuses a row the ledger already holds and writes nothing', async () => {
    const { fileSystem, files } = memory();
    await appendLedgerRow(fileSystem, '/l.jsonl', 'x', { n: 1 }, sha);
    const before = files.get('/l.jsonl');
    await expect(appendLedgerRow(fileSystem, '/l.jsonl', 'x', { n: 1 }, sha)).rejects.toThrow(
      'already holds the row',
    );
    expect(files.get('/l.jsonl')).toBe(before);
  });

  test('refuses to append to a ledger that holds an unsealed row', async () => {
    const { fileSystem } = memory({ '/l.jsonl': '{"id":"old-1"}\n' });
    await expect(appendLedgerRow(fileSystem, '/l.jsonl', 'x', { n: 1 }, sha)).rejects.toThrow(
      'not sealed',
    );
  });
});
