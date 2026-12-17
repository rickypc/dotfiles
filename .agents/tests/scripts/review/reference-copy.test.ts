/**
 * review/reference-copy.ts behavior matrix.
 *
 * Scope: isolated-unit - the SUT stays real, hashing keeps the real SHA-256 implementation behind
 * a mocked module boundary, and the filesystem is a typed in-memory table.
 */

import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realFsPromises from 'node:fs/promises';
import {
  referenceVerificationLine,
  verifyReferenceCopy,
} from '../../../scripts/review/reference-copy.js';

const realCryptoExports = { ...realCrypto };
const realFsPromisesExports = { ...realFsPromises };
const files = new Map<string, string>();

const missingFile = (path: string): never => {
  throw Object.assign(new Error(`ENOENT: no such file ${path}`), { code: 'ENOENT' });
};

mock.module('node:crypto', () => ({
  ...realCryptoExports,
  createHash: realCryptoExports.createHash,
}));

const readFileMock = mock(async (path: string) =>
  files.has(path) ? (files.get(path) as string) : missingFile(path),
);
const statMock = mock(async (path: string) => {
  if (!files.has(path)) {
    return missingFile(path);
  }
  return { size: Buffer.byteLength(files.get(path) as string) };
});

mock.module('node:fs/promises', () => ({
  ...realFsPromisesExports,
  readFile: readFileMock,
  stat: statMock,
}));

afterAll(() => {
  mock.module('node:crypto', () => realCryptoExports);
  mock.module('node:fs/promises', () => realFsPromisesExports);
});

beforeEach(() => {
  files.clear();
});

describe('verifyReferenceCopy', () => {
  test('reports a byte-identical copy as identical', async () => {
    files.set('/run/copy.wav', 'audio bytes');
    files.set('/run/source.wav', 'audio bytes');
    const verification = await verifyReferenceCopy('/run/copy.wav', '/run/source.wav');
    expect(verification.identical).toBe(true);
    expect(verification.sizeMatches).toBe(true);
    expect(verification.copyBytes).toBe(11);
    expect(verification.copySha256).toBe(verification.sourceSha256);
  });

  test('reports a same-size copy with different bytes as not identical', async () => {
    files.set('/run/copy.wav', 'audio bxtes');
    files.set('/run/source.wav', 'audio bytes');
    const verification = await verifyReferenceCopy('/run/copy.wav', '/run/source.wav');
    expect(verification.sizeMatches).toBe(true);
    expect(verification.identical).toBe(false);
  });

  test('reports a different-size copy as not identical', async () => {
    files.set('/run/copy.wav', 'short');
    files.set('/run/source.wav', 'much longer bytes');
    const verification = await verifyReferenceCopy('/run/copy.wav', '/run/source.wav');
    expect(verification.sizeMatches).toBe(false);
    expect(verification.identical).toBe(false);
  });

  test('fails the verification when the copy is missing', async () => {
    files.set('/run/source.wav', 'audio bytes');
    const verification = await verifyReferenceCopy('/run/copy.wav', '/run/source.wav');
    expect(verification.identical).toBe(false);
    expect(verification.copyBytes).toBe(-1);
    expect(verification.copySha256).toBe('');
  });

  test('fails the verification when the source is missing', async () => {
    files.set('/run/copy.wav', 'audio bytes');
    const verification = await verifyReferenceCopy('/run/copy.wav', '/run/source.wav');
    expect(verification.identical).toBe(false);
    expect(verification.sourceBytes).toBe(-1);
    expect(verification.sourceSha256).toBe('');
  });
});

describe('referenceVerificationLine', () => {
  test('prints the byte count and hash prefix for an identical copy', async () => {
    files.set('/run/copy.wav', 'audio bytes');
    files.set('/run/source.wav', 'audio bytes');
    const verification = await verifyReferenceCopy('/run/copy.wav', '/run/source.wav');
    const line = referenceVerificationLine(verification);
    expect(line).toStartWith('verified identical: 11 bytes, sha256 ');
  });

  test('prints both byte counts when the copy is not identical', async () => {
    files.set('/run/copy.wav', 'short');
    files.set('/run/source.wav', 'much longer bytes');
    const verification = await verifyReferenceCopy('/run/copy.wav', '/run/source.wav');
    expect(referenceVerificationLine(verification)).toBe(
      'NOT identical: copy 5 bytes vs source 17 bytes',
    );
  });
});
