import { describe, expect, test } from 'bun:test';
import { parseLedgerText, rowSealed, sealRow } from '../../../utils/quality-engine/ledger.js';
import { migrateLedgerText } from '../../../utils/quality-engine/ledger-migration.js';

const label = (fields: Record<string, unknown>): string => `${String(fields.kind)}`;

const legacy = (id: string, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ id, kind: 'baseline', n: 1, ...extra });

const sha = (text: string): string =>
  `h${text.length}-${[...text].reduce((sum, c) => sum + c.charCodeAt(0), 0)}`;

describe('migrateLedgerText', () => {
  test('seals every legacy row, carries each field, and maps old ids to new ones', () => {
    const text = `${legacy('demo-baseline-1')}\n\n${legacy('demo-attempt-2', { kind: 'attempt', n: 2 })}\n`;
    const migrated = migrateLedgerText(text, '/l.jsonl', label, sha);
    expect(migrated.rows).toBe(2);
    const rows = parseLedgerText(migrated.text, '/l.jsonl', sha);
    expect(rows.map(({ id }) => id)).toEqual(Object.values(migrated.idMap));
    expect(Object.keys(migrated.idMap)).toEqual(['demo-baseline-1', 'demo-attempt-2']);
    const { id: _id, selfSha256: _seal, ...fields } = rows[1] as unknown as Record<string, unknown>;
    expect(fields).toEqual({ kind: 'attempt', n: 2 });
    expect(rows.every((row) => rowSealed(row, sha))).toBe(true);
  });

  test('names an id-less row from its position when the caller supplies a namer', () => {
    const text = `${JSON.stringify({ kind: 'seal', n: 1 })}\n${JSON.stringify({ kind: 'seal', n: 2 })}\n`;
    const migrated = migrateLedgerText(text, '/l.jsonl', label, sha, (_fields, where) => where);
    expect(Object.keys(migrated.idMap)).toEqual(['/l.jsonl:1', '/l.jsonl:2']);
    expect(() => migrateLedgerText(text, '/l.jsonl', label, sha)).toThrow('not a ledger entry');
  });

  test('keeps an already sealed row and is stable when run twice', () => {
    const once = migrateLedgerText(`${legacy('old-1')}\n`, '/l.jsonl', label, sha);
    const twice = migrateLedgerText(once.text, '/l.jsonl', label, sha);
    expect(twice.text).toBe(once.text);
    const [id] = Object.values(once.idMap);
    expect(twice.idMap).toEqual({ [id as string]: id as string });
  });

  test('re-seals a row whose seal does not match instead of trusting it', () => {
    const forged = JSON.stringify({ ...sealRow('x', { kind: 'baseline' }, sha), n: 9 });
    const migrated = migrateLedgerText(`${forged}\n`, '/l.jsonl', label, sha);
    expect(parseLedgerText(migrated.text, '/l.jsonl', sha)).toHaveLength(1);
  });

  test('refuses invalid JSON, a row with no id, and a row the label cannot name', () => {
    expect(() => migrateLedgerText('{bad\n', '/l.jsonl', label, sha)).toThrow(
      '/l.jsonl:1 is not valid JSON.',
    );
    expect(() => migrateLedgerText('[1]\n', '/l.jsonl', label, sha)).toThrow('with an id');
    expect(() => migrateLedgerText('{"id":" "}\n', '/l.jsonl', label, sha)).toThrow('with an id');
    expect(() =>
      migrateLedgerText(
        `${legacy('a-1')}\n`,
        '/l.jsonl',
        () => {
          throw new Error('no label');
        },
        sha,
      ),
    ).toThrow('no label');
  });

  test('refuses two rows that would collapse to one id', () => {
    const text = `${legacy('a-1')}\n${legacy('a-2')}\n`;
    expect(() => migrateLedgerText(text, '/l.jsonl', label, sha)).toThrow('would hold the row');
  });
});
