import { afterAll, expect, mock, test } from 'bun:test';
import * as realOs from 'node:os';
import {
  judgeConceptAdmission,
  type KnowledgeBaseDependencies,
  type KnowledgeBaseSearchReceipt,
  type KnowledgeBaseTelemetry,
  type KnowledgeSearchResult,
  readKnowledgeBaseConcept,
  reconcileConcepts,
  renderOkfConcept,
  searchKnowledgeBase,
  searchKnowledgeBaseWithFallback,
} from '../../../scripts/knowledge-base/index.js';
import { orderedSearchHitsForReceipt } from '../../../scripts/knowledge-base/telemetry.js';
import type { DirectoryEntry, FileSystem } from '../../../utils/filesystem.js';
import type { KnowledgeBaseEnvelope } from '../../../utils/knowledge-base/index.js';
import type { OkfMetadata } from '../../../utils/knowledge-base/okf.js';
import type { CommandExecutor } from '../../../utils/process.js';
import { runKnowledgeBase as run } from '../../helper/knowledge-base.js';

const homedir = mock(() => '/home/kb-test');
const processBoundary = mock(() => '/workspace');
mock.module('node:os', () => ({ ...realOs, homedir }));

const fixedHash = 'a'.repeat(64);
const metadata: OkfMetadata = {
  description: 'Decision workflows for team operations.',
  tags: ['decision', 'workflow'],
  title: 'Decision workflow',
  type: 'note',
};
const conceptContent = renderOkfConcept(
  metadata,
  'Decision workflow records preserve verified team operations.',
);

const memoryFileSystem = (
  files: Map<string, string> = new Map(),
  directories: Readonly<Record<string, readonly DirectoryEntry[]>> = {},
): FileSystem => ({
  exists: async (path) => files.has(path),
  mkdir: async () => undefined,
  readdir: async (path) => directories[path] ?? [],
  readFile: async (path) => {
    const content = files.get(path);
    if (content === undefined) {
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    }
    return content;
  },
  rm: async () => undefined,
  writeFile: async (path, content) => {
    files.set(path, content);
  },
});

const runWithOverrides = (
  args: readonly string[],
  overrides: Partial<KnowledgeBaseDependencies>,
  fileSystem: FileSystem,
) => {
  const write = mock();
  const promise = run(
    args,
    write,
    overrides.capture,
    overrides.search,
    overrides.reconcile,
    overrides.batchSearch,
    overrides.distiller,
    overrides.telemetry,
    fileSystem,
    overrides.cwd ?? processBoundary,
  );
  return { promise, write };
};

const telemetryForTest = () => {
  const admission = mock(async () => undefined);
  const event = mock(async () => 'event-id');
  const usefulness = mock(async () => ({
    eventCount: 1,
    matrixFingerprint: fixedHash,
    resources: [],
    sessionId: 'session-1',
  }));
  const search = mock(async () => 'search-id');
  const report = mock(async () => []);
  const telemetry: KnowledgeBaseTelemetry = {
    admission,
    event,
    report,
    search,
    usefulness,
  };
  return { admission, event, report, search, telemetry, usefulness };
};

afterAll(() => {
  mock.module('node:os', () => realOs);
});

const conceptSearchFileSystem = (): FileSystem =>
  memoryFileSystem(new Map([['/kb/shared/team/decision.md', conceptContent]]), {
    '/kb': [{ isDirectory: () => true, name: 'shared' }],
    '/kb/shared': [{ isDirectory: () => true, name: 'team' }],
    '/kb/shared/team': [{ isDirectory: () => false, name: 'decision.md' }],
  });

const discoveryEnvelope = (results: KnowledgeBaseEnvelope['results']): KnowledgeBaseEnvelope => ({
  attempts: [],
  found: results.length > 0,
  next: [],
  ok: true,
  query: { index: null, input: ['decision'], root: '/kb' },
  reliability: {
    backend: null,
    caveats: [],
    fallbackReason: null,
    indexedAt: null,
    note: 'test receipt',
    refreshed: false,
  },
  results,
  source: 'graph',
  status: results.length > 0 ? 'found' : 'empty',
  transport: 'none',
  verb: 'search',
});

test('judges malformed candidates before any capture and records the admission result', async () => {
  const fileSystem = memoryFileSystem();
  const { admission, telemetry } = telemetryForTest();
  expect(
    judgeConceptAdmission(
      fileSystem,
      'relative',
      'shared/team/decision.md',
      metadata,
      'Decision workflow details.',
      'Observed and verified.',
    ),
  ).rejects.toThrow('absolute path');
  expect(
    judgeConceptAdmission(
      fileSystem,
      '/kb',
      'invalid/path.md',
      metadata,
      'Decision workflow details.',
      'Observed and verified.',
    ),
  ).rejects.toThrow('Invalid KB concept path');

  const malformed = await judgeConceptAdmission(
    fileSystem,
    '/kb',
    'shared/team/decision.md',
    null as unknown as OkfMetadata,
    'Reusable decision workflow content.',
    '',
    telemetry,
  );
  expect(malformed.verdict).toBe('rejected');
  expect(malformed.results.map((result) => result.status)).toEqual([
    'failed',
    'passed',
    'failed',
    'failed',
  ]);
  expect(admission).toHaveBeenCalledTimes(1);
  expect(admission).toHaveBeenCalledWith(
    '/kb',
    expect.objectContaining({
      path: 'shared/team/decision.md',
      verdict: 'rejected',
    }),
  );
});

test('reads the exact OKF revision with optional session attribution', async () => {
  const fileSystem = memoryFileSystem(new Map([['/kb/shared/team/decision.md', conceptContent]]));
  const { event, telemetry } = telemetryForTest();
  expect(
    readKnowledgeBaseConcept(fileSystem, 'relative', 'shared/team/decision.md'),
  ).rejects.toThrow('absolute root');
  expect(readKnowledgeBaseConcept(fileSystem, '/kb', '../private.md')).rejects.toThrow(
    'valid concept-relative path',
  );

  const unattributed = await readKnowledgeBaseConcept(fileSystem, '/kb', 'shared/team/decision.md');
  expect(unattributed).not.toHaveProperty('sessionId');
  const attributed = await readKnowledgeBaseConcept(
    fileSystem,
    '/kb',
    'shared/team/decision.md',
    'session-1',
    telemetry,
  );
  expect(attributed).toMatchObject({
    content: conceptContent,
    metadata,
    path: 'shared/team/decision.md',
    resourceType: 'knowledge',
    sessionId: 'session-1',
  });
  expect(attributed.contentHash).toMatch(/^[0-9a-f]{64}$/u);
  expect(event).toHaveBeenCalledTimes(1);
  expect(event).toHaveBeenCalledWith('/kb', {
    contentHash: attributed.contentHash,
    eventType: 'read',
    resourceId: 'shared/team/decision.md',
    resourceType: 'knowledge',
    sessionId: 'session-1',
  });
});

test('rejects a capture before invoking its writer when admission fails', async () => {
  const capture = mock(async () => ({
    conceptPath: '/kb/shared/team/decision.md',
    rootIndexPath: '/kb/index.md',
    scopeIndexPath: '/kb/shared/index.md',
    subjectIndexPath: '/kb/shared/team/index.md',
  }));
  const { telemetry } = telemetryForTest();
  const { promise } = runWithOverrides(
    [
      'capture',
      '/kb',
      'shared/team/decision.md',
      JSON.stringify(metadata),
      'TODO',
      'Observed and verified.',
    ],
    { capture, telemetry },
    memoryFileSystem(),
  );

  expect(promise).rejects.toThrow('KB admission rejected');
  expect(capture).not.toHaveBeenCalled();
  expect(telemetry.admission).toHaveBeenCalledWith(
    '/kb',
    expect.objectContaining({
      path: 'shared/team/decision.md',
      verdict: 'rejected',
    }),
  );
});

test('reconciliation leaves files untouched when any candidate fails admission', async () => {
  const files = new Map<string, string>();
  const fileSystem = memoryFileSystem(files);
  expect(
    reconcileConcepts(fileSystem, '/kb', {
      canonicalPath: 'shared/team/decision.md',
      links: [],
      operations: [
        {
          body: 'TODO',
          disposition: 'new-primary',
          evidence: 'Observed and verified.',
          metadata,
          relativePath: 'shared/team/decision.md',
        },
      ],
    }),
  ).rejects.toThrow('KB reconciliation admission rejected');
  expect(files.size).toBe(0);
});

test('read command injects the file system and logs the exact accessed content hash', async () => {
  const { event, telemetry } = telemetryForTest();
  const fileSystem = memoryFileSystem(new Map([['/kb/shared/team/decision.md', conceptContent]]));
  const { promise, write } = runWithOverrides(
    ['read', '/kb', 'shared/team/decision.md', '--session-id', 'session-1'],
    { telemetry },
    fileSystem,
  );

  await promise;

  expect(write).toHaveBeenCalled();
  expect(event).toHaveBeenCalledWith(
    '/kb',
    expect.objectContaining({
      eventType: 'read',
      resourceId: 'shared/team/decision.md',
      resourceType: 'knowledge',
      sessionId: 'session-1',
    }),
  );
});

test('related search logs ranked KB concepts including their known content hashes', async () => {
  const fileSystem = conceptSearchFileSystem();
  const concepts = await searchKnowledgeBase(fileSystem, '/kb', 'decision');
  expect(concepts).toHaveLength(1);
  const search = mock(
    async (
      _fileSystem: FileSystem,
      _kbRoot: string,
      _query: string,
    ): Promise<readonly KnowledgeSearchResult[]> => concepts,
  );
  const { search: searchTelemetry, telemetry } = telemetryForTest();
  const { promise } = runWithOverrides(
    ['related', '/kb', 'decision', '--session-id', 'session-1'],
    { search, telemetry },
    fileSystem,
  );

  await promise;

  expect(searchTelemetry).toHaveBeenCalledTimes(1);
  expect(searchTelemetry).toHaveBeenCalledWith('/kb', {
    orderedHits: [
      {
        contentHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
        resourceId: 'shared/team/decision.md',
        resourceType: 'knowledge',
        title: 'Decision workflow',
      },
    ],
    query: 'decision',
    sessionId: 'session-1',
  });
});

test('search telemetry records only the narrowed concepts in order', async () => {
  const { search: searchTelemetry, telemetry } = telemetryForTest();
  const { promise } = runWithOverrides(
    ['search', '/kb', 'decision', '--session-id', 'session-1'],
    { cwd: () => '/workspace', telemetry },
    conceptSearchFileSystem(),
  );
  await promise;
  expect(searchTelemetry).toHaveBeenCalledWith('/kb', {
    orderedHits: [
      {
        contentHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
        resourceId: 'shared/team/decision.md',
        resourceType: 'knowledge',
        title: 'Decision workflow',
      },
    ],
    query: 'decision',
    sessionId: 'session-1',
  });
});
test('search without a session id and with an explicit project scope still narrows to shared', async () => {
  const { search: searchTelemetry, telemetry } = telemetryForTest();
  const { promise } = runWithOverrides(
    ['search', '/kb', 'decision', '--project', 'shared'],
    { telemetry },
    conceptSearchFileSystem(),
  );
  await promise;
  expect(searchTelemetry).toHaveBeenCalledWith('/kb', {
    orderedHits: [expect.objectContaining({ resourceId: 'shared/team/decision.md' })],
    query: 'decision',
  });
});
test('receipt hits keep concepts first and drop discovery results without an identifier', async () => {
  const concepts = await searchKnowledgeBase(conceptSearchFileSystem(), '/kb', 'decision');
  const hits = orderedSearchHitsForReceipt({
    concepts,
    discovery: discoveryEnvelope([
      { detail: null, kind: 'symbol', location: null, name: 'qualified-result' },
      { detail: null, kind: 'file', location: '/repo/src/file.ts', name: 'file-result' },
      { detail: null, kind: 'symbol', location: '  ', name: null },
      { detail: null, kind: 'symbol', location: null, name: '' },
    ]),
    kbInfo: { availableIndexes: [], resolvedRoot: '/kb' },
  });
  expect(hits.map((hit) => hit.resourceId)).toEqual([
    'shared/team/decision.md',
    'qualified-result',
    '/repo/src/file.ts',
  ]);
});
test('batch search logs each query receipt under the same harness session', async () => {
  const discovery = discoveryEnvelope([
    { detail: null, kind: 'file', location: '/repo/guide.md', name: 'guide' },
  ]);
  const receipt: KnowledgeBaseSearchReceipt = {
    concepts: [],
    discovery,
    kbInfo: { availableIndexes: [], resolvedRoot: '/kb' },
  };
  const batchSearch = mock(
    async (
      _fileSystem: FileSystem,
      _executor: CommandExecutor,
      _kbRoot: string,
      queries: readonly string[],
    ) => queries.map((query) => ({ query, receipt })),
  );
  const { search: searchTelemetry, telemetry } = telemetryForTest();
  const { promise } = runWithOverrides(
    ['search-batch', '/kb', 'decision', 'workflow', '--session-id', 'session-1'],
    { batchSearch, telemetry },
    memoryFileSystem(),
  );

  await promise;

  expect(searchTelemetry).toHaveBeenCalledTimes(2);
  expect(searchTelemetry).toHaveBeenNthCalledWith(1, '/kb', {
    orderedHits: [{ resourceId: '/repo/guide.md', resourceType: 'other', title: 'guide' }],
    query: 'decision',
    sessionId: 'session-1',
  });
  expect(searchTelemetry).toHaveBeenNthCalledWith(2, '/kb', {
    orderedHits: [{ resourceId: '/repo/guide.md', resourceType: 'other', title: 'guide' }],
    query: 'workflow',
    sessionId: 'session-1',
  });
});

test('log-event validates paths and JSON before appending a harness-neutral event', async () => {
  const fileSystem = memoryFileSystem(
    new Map([
      [
        '/tmp/event.json',
        JSON.stringify({
          contentHash: fixedHash,
          eventType: 'user-feedback',
          feedback: 'helpful',
          resourceId: 'shared/team/decision.md',
          resourceType: 'knowledge',
          sessionId: 'session-1',
        }),
      ],
      ['/tmp/invalid.json', '{bad json'],
    ]),
  );
  const { event, telemetry } = telemetryForTest();
  const invalidPath = runWithOverrides(
    ['log-event', '/kb', 'relative-event.json'],
    { telemetry },
    fileSystem,
  );
  expect(invalidPath.promise).rejects.toThrow('event path must be absolute');

  const invalidJson = runWithOverrides(
    ['log-event', '/kb', '/tmp/invalid.json'],
    { telemetry },
    fileSystem,
  );
  expect(invalidJson.promise).rejects.toThrow('must be valid JSON');

  const valid = runWithOverrides(
    ['log-event', '/kb', '/tmp/event.json'],
    { telemetry },
    fileSystem,
  );
  await valid.promise;
  expect(event).toHaveBeenCalledTimes(1);
  expect(event).toHaveBeenCalledWith(
    '/kb',
    expect.objectContaining({
      eventType: 'user-feedback',
      resourceId: 'shared/team/decision.md',
      sessionId: 'session-1',
    }),
  );
  expect(valid.write.mock.calls[0]?.[0]).toContain('/.knowledge-base/telemetry.sqlite');
});

test('usefulness and report commands delegate to telemetry with exact session identifiers', async () => {
  const telemetry = telemetryForTest();
  const usefulness = runWithOverrides(
    ['judge-usefulness', '/kb', 'session-1'],
    { telemetry },
    memoryFileSystem(),
  );
  await usefulness.promise;
  expect(telemetry.usefulness).toHaveBeenCalledWith('/kb', 'session-1');

  const report = runWithOverrides(
    ['report', '/kb', 'session-1'],
    { telemetry },
    memoryFileSystem(),
  );
  await report.promise;
  expect(telemetry.report).toHaveBeenCalledWith('/kb', 'session-1');
});

test('search batch returns ordered receipts without requiring telemetry', async () => {
  const receipt: KnowledgeBaseSearchReceipt = {
    concepts: [],
    discovery: discoveryEnvelope([]),
    kbInfo: { availableIndexes: [], resolvedRoot: '/kb' },
  };
  const batchSearch = mock(
    async (
      _fileSystem: FileSystem,
      _executor: CommandExecutor,
      _kbRoot: string,
      queries: readonly string[],
    ) => queries.map((query) => ({ query, receipt })),
  );

  const { promise } = runWithOverrides(
    ['search-batch', '/kb', 'decision'],
    { batchSearch },
    memoryFileSystem(),
  );

  await promise;
  expect(batchSearch).toHaveBeenCalledTimes(1);
});

test('fallback search receipt type remains harness neutral', async () => {
  const result = await searchKnowledgeBaseWithFallback(
    memoryFileSystem(),
    async () => ({ code: 0, stderr: '', stdout: '' }),
    '/kb',
    'decision',
  );
  expect(result.discovery.transport).toBe('none');
  expect(result.kbInfo.resolvedRoot).toBe('/kb');
});
