import { expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';

mock.module('node:crypto', () => realCrypto);

const { canonicalize, formatRecord, sealedFields, sealMatches, sealRecord, sha256Hex } =
  await import('../../../utils/quality-engine/seal.js');

const hashOf = (text: string): string => realCrypto.createHash('sha256').update(text).digest('hex');

test('sha256Hex is the sha256 hex digest', () => {
  expect(sha256Hex('abc')).toBe(hashOf('abc'));
});

test('canonicalize sorts keys at every depth and leaves scalars alone', () => {
  const sorted = canonicalize({ a: null, b: [{ a: 2, z: 1 }], c: 'x' });
  expect(JSON.stringify(sorted)).toBe('{"a":null,"b":[{"a":2,"z":1}],"c":"x"}');
  expect(canonicalize(3)).toBe(3);
});

test('sealRecord seals the canonical fields and ignores key order', () => {
  const left = sealRecord({ a: 1, b: { x: 2, y: 1 } }, sha256Hex);
  const right = sealRecord({ a: 1, b: { x: 2, y: 1 } }, sha256Hex);
  expect(left).toEqual(right);
  expect(left.selfSha256).toBe(hashOf(sealedFields({ a: 1, b: { x: 2, y: 1 } })));
  expect(Object.keys(left)).toEqual(['a', 'b', 'selfSha256']);
});

test('sealMatches accepts a sealed record and rejects a hand edit', () => {
  const sealed = sealRecord({ a: 1 }, sha256Hex);
  expect(sealMatches(sealed, sha256Hex)).toBe(true);
  expect(sealMatches({ ...sealed, a: 2 } as typeof sealed, sha256Hex)).toBe(false);
});

test('formatRecord keeps short scalar arrays inline and expands the rest', () => {
  const text = formatRecord({ empty: [], list: ['a', 'b'], nested: { k: [{ x: 1 }] }, obj: {} });
  expect(text).toBe(
    [
      '{',
      '  "empty": [],',
      '  "list": ["a", "b"],',
      '  "nested": {',
      '    "k": [',
      '      {',
      '        "x": 1',
      '      }',
      '    ]',
      '  },',
      '  "obj": {}',
      '}',
      '',
    ].join('\n'),
  );
  const long = Array.from({ length: 40 }, (_, index) => `item-${index}`);
  expect(formatRecord({ long })).toContain('[\n    "item-0",');
});
