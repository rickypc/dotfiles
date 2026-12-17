import { expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realOs from 'node:os';
import * as realBinaryRouter from '../../../utils/knowledge-base/binary/router.js';
import * as realSearchFallback from '../../../utils/knowledge-base/search-fallback.js';
import * as realTransport from '../../../utils/knowledge-base/transport.js';
import * as realProcess from '../../../utils/process.js';

mock.module('node:crypto', () => realCrypto);
mock.module('node:os', () => realOs);
mock.module('./binary-router.js', () => realBinaryRouter);
mock.module('./process.js', () => realProcess);
mock.module('./knowledge-base-transport.js', () => realTransport);
mock.module('./search-fallback.js', () => realSearchFallback);

// One shared filesystem boundary for the whole suite, registered before any system under test.
await import('../../helper/fs-mock.js');

const { capDetail } = await import('../../../utils/knowledge-base/envelope.js');

test('caps over-limit attempt details with a truncation suffix and keeps short text verbatim', () => {
  const long = 'x'.repeat(20_001);
  expect(capDetail(long)).toBe(`${'x'.repeat(20_000)}\n...truncated 1 chars`);
  expect(capDetail('short attempt detail')).toBe('short attempt detail');
});

test('condenses attempts to strategy codes with compact status strings', async () => {
  const { condenseKnowledgeBaseEnvelope } = await import(
    '../../../utils/knowledge-base/envelope.js'
  );
  const envelope = {
    attempts: [
      {
        command: 'rg --color never --fixed-strings needle /repo',
        detail: '/repo/file.ts:1:needle',
        status: 'found' as const,
        strategy: 'rg-literal',
      },
      {
        command: 'rg --color never --ignore-case needle /repo',
        detail: 'Exit code 1.',
        status: 'not-found' as const,
        strategy: 'rg-literal-ignore-case',
      },
      {
        command: 'cli:list_projects',
        detail: 'boom\nsecond line',
        status: 'error' as const,
        strategy: 'resolve-index',
      },
      {
        command: 'rg --files /repo',
        detail: 'Skipped because indexed search found a match.',
        status: 'skipped' as const,
        strategy: 'rg-files',
      },
    ],
    found: true,
    next: ['read <approved-root> <qualified-name> for one snippet'],
    ok: true,
    query: { index: 'repo', input: ['needle'], root: '/repo' },
    reliability: {
      backend: 'codebase-memory-mcp via mcp',
      caveats: [],
      fallbackReason: null,
      indexedAt: null,
      note: 'Index repo ready.',
      refreshed: false,
    },
    results: [],
    source: 'fallback' as const,
    status: 'found' as const,
    transport: 'mcp' as const,
    verb: 'search' as const,
  };
  const condensed = condenseKnowledgeBaseEnvelope(envelope);
  expect(condensed.attempts).toEqual([
    { status: 'found', strategy: 'rg-literal' },
    { status: 'not-found (EXIT:1)', strategy: 'rg-literal-ignore-case' },
    { status: 'error (boom second line)', strategy: 'resolve-index' },
    {
      status: 'skipped (Skipped because indexed search found a match.)',
      strategy: 'rg-files',
    },
  ]);
  expect(condensed.found).toBeTrue();
  expect(condensed.next).toEqual(envelope.next);
  expect(condensed.reliability).toEqual(envelope.reliability);
  expect(condensed.results).toEqual(envelope.results);
  expect(condensed.source).toBe('fallback');
  expect(condensed.status).toBe('found');
  expect(condensed.transport).toBe('mcp');
  expect(condensed.verb).toBe('search');
});

test('the default search output keeps eight compact results and names the omitted count', async () => {
  const { condenseKnowledgeBaseEnvelope } = await import(
    '../../../utils/knowledge-base/envelope.js'
  );
  const results = Array.from({ length: 10 }, (_, index) => ({
    detail: `first line ${index}\nsecond line ${'y'.repeat(300)}`,
    kind: 'location' as const,
    location: `/repo/file-${index}.ts:${index + 1}`,
    name: null,
    slot: 'needle',
  }));
  const connection = {
    detail: `${'a'.repeat(160)}\n${'b'.repeat(160)}`,
    kind: 'connection' as const,
    location: null,
    name: 'a <-> b',
  };
  const envelope = {
    attempts: [],
    found: true,
    next: [],
    ok: true,
    query: { index: null, input: ['needle'], root: '/repo' },
    reliability: {
      backend: null,
      caveats: ['kept caveat'],
      fallbackReason: null,
      indexedAt: null,
      note: '',
      refreshed: false,
    },
    results: [connection, ...results],
    source: 'fallback' as const,
    status: 'found' as const,
    transport: 'none' as const,
    verb: 'search' as const,
  };
  const condensed = condenseKnowledgeBaseEnvelope(envelope);
  expect(condensed.results).toHaveLength(8);
  expect(condensed.results[0]).toEqual(connection);
  expect(condensed.results[1]).toEqual({
    detail: 'first line 0',
    kind: 'location',
    location: '/repo/file-0.ts:1',
    name: null,
  });
  expect(condensed.reliability.caveats).toEqual([
    'kept caveat',
    '3 more results omitted; rerun with --verbose for all.',
  ]);
  const long = condenseKnowledgeBaseEnvelope({
    ...envelope,
    results: [{ ...results[0], detail: 'z'.repeat(400) }],
  });
  expect(long.results[0]?.detail).toHaveLength(160);
  expect(long.reliability.caveats).toEqual(['kept caveat']);
  const empty = condenseKnowledgeBaseEnvelope({
    ...envelope,
    results: [{ ...results[0], detail: null }],
  });
  expect(empty.results[0]?.detail).toBeNull();
});

test('read envelopes keep every result and every detail line in the default output', async () => {
  const { condenseKnowledgeBaseEnvelope } = await import(
    '../../../utils/knowledge-base/envelope.js'
  );
  const fragment = Array.from({ length: 12 }, (_, index) => `${index + 1}|line`).join('\n');
  const results = Array.from({ length: 10 }, (_, index) => ({
    detail: fragment,
    kind: 'text' as const,
    location: `/repo/a.ts:${index + 1}-${index + 12}`,
    name: '/repo/a.ts',
  }));
  const condensed = condenseKnowledgeBaseEnvelope({
    attempts: [],
    found: true,
    next: [],
    ok: true,
    query: { index: null, input: [], root: '/repo' },
    reliability: {
      backend: null,
      caveats: [],
      fallbackReason: null,
      indexedAt: null,
      note: '',
      refreshed: false,
    },
    results,
    source: 'file',
    status: 'found',
    transport: 'none',
    verb: 'read',
  });
  expect(condensed.results).toEqual(results);
  expect(condensed.reliability.caveats).toEqual([]);
});
