/**
 * review-surface/staleness.ts behavior matrix.
 *
 * Scope: isolated-unit - the SUT and the real payload-path helper stay real; the filesystem
 * `stat` boundary is module-mocked with a typed modification-time table.
 */

import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import * as realFsPromises from 'node:fs/promises';
import { sweepStaleness } from '../../../utils/review-surface/staleness.js';

const realFsPromisesExports = { ...realFsPromises };
const mtimes = new Map<string, number>();

const missingFile = (path: string): never => {
  throw Object.assign(new Error(`ENOENT: no such file ${path}`), { code: 'ENOENT' });
};

const statMock = mock(async (path: string) => {
  const mtimeMs = mtimes.get(path);
  if (mtimeMs === undefined) {
    return missingFile(path);
  }
  return { mtimeMs };
});

mock.module('node:fs/promises', () => ({
  ...realFsPromisesExports,
  stat: statMock,
}));

afterAll(() => {
  mock.module('node:fs/promises', () => realFsPromisesExports);
});

beforeEach(() => {
  mtimes.clear();
});

describe('sweepStaleness', () => {
  test('reports an artifact fresh when its payload is newer than the generator', async () => {
    mtimes.set('/run/gen.ts', 100);
    mtimes.set('/run/a.wav.payload.json', 200);
    const report = await sweepStaleness({
      artifacts: ['/run/a.wav'],
      generators: ['/run/gen.ts'],
    });
    expect(report.fresh).toEqual(['/run/a.wav']);
    expect(report.stale).toEqual([]);
    expect(report.entries[0]).toEqual({
      artifact: '/run/a.wav',
      generatorMtimeMs: 100,
      payloadMtimeMs: 200,
      reason: 'fresh',
    });
    expect(report.generators).toEqual(['/run/gen.ts']);
  });

  test('reports an artifact stale when its payload predates the generator', async () => {
    mtimes.set('/run/gen.ts', 300);
    mtimes.set('/run/a.wav.payload.json', 200);
    const report = await sweepStaleness({
      artifacts: ['/run/a.wav'],
      generators: ['/run/gen.ts'],
    });
    expect(report.stale).toEqual(['/run/a.wav']);
    expect(report.entries[0]?.reason).toBe('generator-newer');
  });

  test('reports an artifact stale when it carries no payload at all', async () => {
    mtimes.set('/run/gen.ts', 100);
    const report = await sweepStaleness({
      artifacts: ['/run/a.wav'],
      generators: ['/run/gen.ts'],
    });
    expect(report.entries[0]).toEqual({
      artifact: '/run/a.wav',
      generatorMtimeMs: 100,
      payloadMtimeMs: null,
      reason: 'missing-payload',
    });
  });

  test('takes the newest generator modification time across generators', async () => {
    mtimes.set('/run/old.ts', 100);
    mtimes.set('/run/new.ts', 500);
    mtimes.set('/run/a.wav.payload.json', 300);
    const report = await sweepStaleness({
      artifacts: ['/run/a.wav'],
      generators: ['/run/old.ts', '/run/new.ts'],
    });
    expect(report.entries[0]?.generatorMtimeMs).toBe(500);
    expect(report.entries[0]?.reason).toBe('generator-newer');
  });

  test('marks every artifact stale when no generator can be read', async () => {
    const report = await sweepStaleness({
      artifacts: ['/run/a.wav', '/run/b.wav'],
      generators: ['/run/missing.ts'],
    });
    expect(report.fresh).toEqual([]);
    expect(report.stale).toEqual(['/run/a.wav', '/run/b.wav']);
    expect(report.entries.map((entry) => entry.generatorMtimeMs)).toEqual([Number.NaN, Number.NaN]);
    expect(report.entries.every((entry) => entry.reason === 'generator-newer')).toBe(true);
  });
});
