/**
 * triage/review-session.ts behavior matrix.
 *
 * Scope: isolated-unit - the SUT stays real, the registry filesystem boundary is a typed
 * in-memory map, and liveness is injected so no test signals a real process.
 */

import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import * as realFsPromises from 'node:fs/promises';
import {
  claimReviewSession,
  processIsAlive,
  readReviewSession,
  readSessionRecord,
  releaseReviewSession,
  reviewSessionPath,
  sessionKeyOf,
  stopReviewSession,
} from '../../../scripts/triage/review-session.js';

const realFsPromisesExports = { ...realFsPromises };
const files = new Map<string, string>();
const unlinkFailures = new Set<string>();

const missingFile = (path: string): never => {
  throw Object.assign(new Error(`ENOENT: no such file ${path}`), { code: 'ENOENT' });
};

const readFileMock = mock(async (path: string) =>
  files.has(path) ? (files.get(path) as string) : missingFile(path),
);
const writeFileMock = mock(async (path: string, content: string) => {
  files.set(path, content);
});
const unlinkMock = mock(async (path: string) => {
  if (!files.has(path) || unlinkFailures.has(path)) {
    return missingFile(path);
  }
  files.delete(path);
});

mock.module('node:fs/promises', () => ({
  ...realFsPromisesExports,
  readFile: readFileMock,
  unlink: unlinkMock,
  writeFile: writeFileMock,
}));

afterAll(() => {
  mock.module('node:fs/promises', () => realFsPromisesExports);
});

beforeEach(() => {
  files.clear();
  unlinkFailures.clear();
});

const alwaysAlive = (): boolean => true;

const entry = (
  pid: number,
): {
  readonly pid: number;
  readonly port: number;
  readonly startedAt: string;
  readonly stateFile: string;
  readonly url: string;
} => ({
  pid,
  port: 4100,
  startedAt: '2026-12-12T00:00:00.000Z',
  stateFile: '/run/manifest.review-state.json',
  url: `http://127.0.0.1:4100`,
});

const neverAlive = (): boolean => false;

describe('sessionKeyOf', () => {
  test('prefers an explicit session override', () => {
    expect(sessionKeyOf({ TRIAGE_REVIEW_SESSION: 'Custom Key 7' })).toBe('custom-key-7');
  });

  test('falls back to the harness session id, then to local', () => {
    expect(sessionKeyOf({ DSH_SESSION_ID: 'session_9f2c' })).toBe('session-9f2c');
    expect(sessionKeyOf({})).toBe('local');
  });

  test('normalizes to a filesystem-safe key and truncates it', () => {
    const key = sessionKeyOf({ TRIAGE_REVIEW_SESSION: `x${'y'.repeat(120)}/../..` });
    expect(key).toMatch(/^[a-z0-9-]+$/u);
    expect(key.length).toBeLessThanOrEqual(40);
  });
});

describe('reviewSessionPath', () => {
  test('names one registry file per session inside the temporary root', () => {
    expect(reviewSessionPath('local', '/tmp')).toBe('/tmp/triage-review-session-local.json');
  });
});

describe('processIsAlive', () => {
  test('reports this process alive and an unused process id dead', () => {
    expect(processIsAlive(process.pid)).toBe(true);
    expect(processIsAlive(999_999)).toBe(false);
  });
});

describe('readReviewSession', () => {
  test('reports a free slot when the registry file is absent', async () => {
    expect(await readReviewSession('/tmp/registry.json', alwaysAlive)).toBeNull();
  });

  test.each([
    ['not JSON', 'not json'],
    ['a JSON scalar', '5'],
    ['a JSON array', '[]'],
    ['an entry missing its port', '{"session":{"pid":1,"stateFile":"/s","url":"/u"}}'],
    ['a null session', '{"session":null}'],
  ])('reports a free slot for %s', async (_label, content) => {
    files.set('/tmp/registry.json', content);
    expect(await readReviewSession('/tmp/registry.json', alwaysAlive)).toBeNull();
  });

  test('returns the live holder', async () => {
    files.set('/tmp/registry.json', JSON.stringify({ session: entry(4242) }));
    expect(await readReviewSession('/tmp/registry.json', alwaysAlive)).toEqual(entry(4242));
  });

  test('reports a free slot when the holder is dead', async () => {
    files.set('/tmp/registry.json', JSON.stringify({ session: entry(4242) }));
    expect(await readReviewSession('/tmp/registry.json', neverAlive)).toBeNull();
  });
});

describe('claimReviewSession', () => {
  test('claims a free slot and writes the entry', async () => {
    const claim = await claimReviewSession('/tmp/registry.json', entry(4242), alwaysAlive);
    expect(claim).toEqual({ claimed: true, existing: null });
    expect(JSON.parse(files.get('/tmp/registry.json') as string)).toEqual({ session: entry(4242) });
  });

  test('refuses to claim a slot a live server already holds', async () => {
    files.set('/tmp/registry.json', JSON.stringify({ session: entry(4242) }));
    const claim = await claimReviewSession('/tmp/registry.json', entry(777), alwaysAlive);
    expect(claim).toEqual({ claimed: false, existing: entry(4242) });
    expect(JSON.parse(files.get('/tmp/registry.json') as string)).toEqual({ session: entry(4242) });
  });

  test('replaces a slot whose holder is dead', async () => {
    files.set('/tmp/registry.json', JSON.stringify({ session: entry(4242) }));
    const claim = await claimReviewSession('/tmp/registry.json', entry(777), neverAlive);
    expect(claim).toEqual({ claimed: true, existing: null });
    expect(JSON.parse(files.get('/tmp/registry.json') as string)).toEqual({ session: entry(777) });
  });
});

describe('releaseReviewSession', () => {
  test('releases the slot when the holder matches and reports it', async () => {
    files.set('/tmp/registry.json', JSON.stringify({ session: entry(4242) }));
    expect(await releaseReviewSession('/tmp/registry.json', entry(4242))).toBe(true);
    expect(files.has('/tmp/registry.json')).toBe(false);
  });

  test('refuses to release a slot another process holds', async () => {
    files.set('/tmp/registry.json', JSON.stringify({ session: entry(4242) }));
    expect(await releaseReviewSession('/tmp/registry.json', entry(777))).toBe(false);
    expect(files.has('/tmp/registry.json')).toBe(true);
  });

  test('reports a free slot as not released', async () => {
    expect(await releaseReviewSession('/tmp/registry.json', entry(4242))).toBe(false);
  });

  test('reports a failed removal as not released and keeps the registry file', async () => {
    files.set('/tmp/registry.json', JSON.stringify({ session: entry(4242) }));
    unlinkFailures.add('/tmp/registry.json');
    expect(await releaseReviewSession('/tmp/registry.json', entry(4242))).toBe(false);
    expect(files.has('/tmp/registry.json')).toBe(true);
  });
});

describe('readSessionRecord', () => {
  test('returns the recorded entry without judging liveness', async () => {
    files.set('/tmp/registry.json', JSON.stringify({ session: entry(4242) }));
    expect(await readSessionRecord('/tmp/registry.json')).toEqual(entry(4242));
  });

  test('returns null for a free, malformed, or dead-holder registry', async () => {
    expect(await readSessionRecord('/tmp/registry.json')).toBeNull();
    files.set('/tmp/registry.json', 'not json');
    expect(await readSessionRecord('/tmp/registry.json')).toBeNull();
  });
});

describe('stopReviewSession', () => {
  test('signals the live holder, releases the slot, and reports its address', async () => {
    files.set('/tmp/registry.json', JSON.stringify({ session: entry(4242) }));
    const signalled: number[] = [];
    const result = await stopReviewSession(
      '/tmp/registry.json',
      (pid: number) => {
        signalled.push(pid);
      },
      alwaysAlive,
    );
    expect(signalled).toEqual([4242]);
    expect(result).toEqual({ stopped: true, url: entry(4242).url });
    expect(files.has('/tmp/registry.json')).toBe(false);
  });

  test('reports nothing stopped when the slot is free or its holder is dead', async () => {
    expect(await stopReviewSession('/tmp/registry.json', () => undefined, alwaysAlive)).toEqual({
      stopped: false,
      url: null,
    });
    files.set('/tmp/registry.json', JSON.stringify({ session: entry(4242) }));
    expect(await stopReviewSession('/tmp/registry.json', () => undefined, neverAlive)).toEqual({
      stopped: false,
      url: null,
    });
    expect(files.has('/tmp/registry.json')).toBe(true);
  });

  test('releases the slot when the signal fails because the holder died in between', async () => {
    files.set('/tmp/registry.json', JSON.stringify({ session: entry(4242) }));
    const result = await stopReviewSession(
      '/tmp/registry.json',
      () => {
        throw new Error('ESRCH');
      },
      alwaysAlive,
    );
    expect(result.stopped).toBe(true);
    expect(files.has('/tmp/registry.json')).toBe(false);
  });
});
