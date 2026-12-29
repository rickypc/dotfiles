import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import * as realFsPromises from 'node:fs/promises';
import * as fc from 'fast-check';
import { payloadPathFor, readPayload, writePayload } from '../../../utils/review/pairing.js';

const realFsPromisesExports = { ...realFsPromises };
const files = new Map<string, string>();
const missingFile = (path: string): never => {
  throw Object.assign(new Error(`ENOENT: no such file ${path}`), { code: 'ENOENT' });
};

mock.module('node:fs/promises', () => ({
  ...realFsPromisesExports,
  mkdir: mock(async () => undefined),
  readFile: mock(async (path: string) =>
    files.has(path) ? (files.get(path) as string) : missingFile(path),
  ),
  writeFile: mock(async (path: string, content: string) => {
    files.set(path, content);
  }),
}));

afterAll(() => {
  mock.module('node:fs/promises', () => realFsPromisesExports);
});

beforeEach(() => {
  files.clear();
});

const artifact = fc.stringMatching(/^\/[a-z]{1,8}\/[a-z]{1,8}\.wav$/u);
const payload = fc.string().filter((value) => value.trim().length > 0);

describe('pairing properties', () => {
  test('payloadPathFor is deterministic and injective per artifact', async () => {
    await fc.assert(
      fc.property(artifact, artifact, (first, second) => {
        expect(payloadPathFor(first)).toBe(payloadPathFor(first));
        expect(payloadPathFor(first) === payloadPathFor(second)).toBe(first === second);
      }),
    );
  });

  test('writePayload then readPayload returns the payload', async () => {
    await fc.assert(
      fc.property(artifact, payload, async (path, text) => {
        await writePayload(path, text);
        expect(await readPayload(path)).toBe(text);
      }),
    );
  });
});
