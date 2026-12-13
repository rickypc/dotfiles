/**
 * review-surface/pairing.ts behavior matrix.
 *
 * Scope: isolated-unit - the SUT stays real and every filesystem boundary is module-mocked with a
 * typed in-memory map, so no test touches the real disk.
 */

import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import * as realFsPromises from 'node:fs/promises';
import {
  pairPayloads,
  payloadPathFor,
  readPayload,
  readPayloads,
  writePayload,
} from '../../../utils/review-surface/pairing.js';

const realFsPromisesExports = { ...realFsPromises };
const files = new Map<string, string>();

const missingFile = (path: string): never => {
  throw Object.assign(new Error(`ENOENT: no such file ${path}`), { code: 'ENOENT' });
};

const mkdirMock = mock(async (_path: string, _options?: { recursive?: boolean }) => undefined);
const readFileMock = mock(async (path: string) =>
  files.has(path) ? (files.get(path) as string) : missingFile(path),
);
const writeFileMock = mock(async (path: string, content: string) => {
  files.set(path, content);
});

mock.module('node:fs/promises', () => ({
  ...realFsPromisesExports,
  mkdir: mkdirMock,
  readFile: readFileMock,
  writeFile: writeFileMock,
}));

afterAll(() => {
  mock.module('node:fs/promises', () => realFsPromisesExports);
});

beforeEach(() => {
  files.clear();
});

describe('payloadPathFor', () => {
  test('appends the sidecar suffix beside the artifact', () => {
    expect(payloadPathFor('/tmp/run/a.wav')).toBe('/tmp/run/a.wav.payload.json');
  });
});

describe('writePayload', () => {
  test('writes the payload as a JSON string with a trailing newline', async () => {
    const pair = await writePayload('/tmp/run/a.wav', 'the payload');
    expect(pair).toEqual({
      artifact: '/tmp/run/a.wav',
      payload: 'the payload',
      payloadPath: '/tmp/run/a.wav.payload.json',
    });
    expect(files.get('/tmp/run/a.wav.payload.json')).toBe('"the payload"\n');
    expect(mkdirMock).toHaveBeenCalledTimes(1);
  });

  test('refuses a blank payload and writes nothing', async () => {
    expect(writePayload('/tmp/run/a.wav', '   \n ')).rejects.toThrow(
      'Refusing to pair a blank payload beside /tmp/run/a.wav.',
    );
    expect(files.size).toBe(0);
  });
});

describe('readPayload', () => {
  test('reads the payload back out of the sidecar', async () => {
    files.set('/tmp/run/a.wav.payload.json', '"the payload"\n');
    expect(await readPayload('/tmp/run/a.wav')).toBe('the payload');
  });

  test.each([
    ['a missing sidecar', undefined],
    ['a blank sidecar', '""'],
    ['a non-string sidecar', '5'],
    ['a null sidecar', 'null'],
  ])('reports %s as no payload', async (_label, content) => {
    if (content !== undefined) {
      files.set('/tmp/run/a.wav.payload.json', content);
    }
    expect(await readPayload('/tmp/run/a.wav')).toBeNull();
  });
});

describe('pairPayloads and readPayloads', () => {
  test('pairs many payloads in input order', async () => {
    const pairs = await pairPayloads([
      { artifact: '/tmp/run/a.wav', payload: 'first' },
      { artifact: '/tmp/run/b.wav', payload: 'second' },
    ]);
    expect(pairs.map((pair) => pair.payload)).toEqual(['first', 'second']);
  });

  test('reads many payloads back, keyed by artifact, with nulls for the unpaired', async () => {
    await pairPayloads([{ artifact: '/tmp/run/a.wav', payload: 'first' }]);
    const payloads = await readPayloads(['/tmp/run/a.wav', '/tmp/run/b.wav']);
    expect(payloads.get('/tmp/run/a.wav')).toBe('first');
    expect(payloads.get('/tmp/run/b.wav')).toBeNull();
  });
});
