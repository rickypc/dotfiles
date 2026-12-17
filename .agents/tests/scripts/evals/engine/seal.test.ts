import { expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';

mock.module('node:crypto', () => realCrypto);

const { sha256Hex } = await import('../../../../scripts/evals/engine/seal.js');

const hashOf = (text: string): string => realCrypto.createHash('sha256').update(text).digest('hex');

test('sha256Hex is the sha256 hex digest', () => {
  expect(sha256Hex('abc')).toBe(hashOf('abc'));
});
