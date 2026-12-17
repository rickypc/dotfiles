import { expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realOs from 'node:os';
import * as realBinaryRouter from '../../../utils/knowledge-base/binary/router.js';
import type { FreshnessDependencies } from '../../../utils/knowledge-base/freshness.js';
import * as realSearchFallback from '../../../utils/knowledge-base/search-fallback.js';
import type {
  KnowledgeBaseBackendCall,
  KnowledgeBaseBackendResult,
  KnowledgeBaseTransport,
} from '../../../utils/knowledge-base/transport.js';
import * as realTransport from '../../../utils/knowledge-base/transport.js';
import type { CommandExecutor } from '../../../utils/process.js';
import * as realProcess from '../../../utils/process.js';

mock.module('node:crypto', () => realCrypto);
mock.module('node:os', () => realOs);
mock.module('./binary-router.js', () => realBinaryRouter);
mock.module('./process.js', () => realProcess);
mock.module('./knowledge-base-transport.js', () => realTransport);
mock.module('./search-fallback.js', () => realSearchFallback);

// One shared filesystem boundary for the whole suite, registered before any system under test.
const { readdirMock, realFs, statMock } = await import('../../helper/fs-mock.js');
const { directoryEntryLimit, readTargetShape, knowledgeBaseRead } = await import(
  '../../../utils/knowledge-base/read-target.js'
);

const projectsTable = [
  'projects: 3  (cols: name root_path branch)',
  '  repo /repo main',
  '  nested /repo/nested main',
  '  spaced "/repo/with space" main',
  'total: 3',
  'returned: 3',
  'has_more: false',
  '',
].join('\n');

const readyStatus = [
  'project: repo',
  'nodes: 1',
  'edges: 1',
  'status: ready',
  'root_path: /repo',
  'indexed_at: 2026-09-25T08:22:24Z',
  'parse_partial:',
  '  files: 0',
  '',
].join('\n');

const notReadyStatus = 'project: repo\nstatus: not ready\n';

const backendError = (text: string): KnowledgeBaseBackendResult => ({
  error: text,
  isError: true,
  text,
});

const backendText = (text: string): KnowledgeBaseBackendResult => ({
  error: null,
  isError: false,
  text,
});

const executorFor = (stdout: string, code = 0) =>
  mock(async () => ({ code, stderr: '', stdout })) as unknown as CommandExecutor;

const fakeTransport = (
  handler: (call: KnowledgeBaseBackendCall) => KnowledgeBaseBackendResult | Error,
  kind: 'cli' | 'mcp' = 'mcp',
): KnowledgeBaseTransport => ({
  call: mock(async (call: KnowledgeBaseBackendCall) => {
    const answered = handler(call);
    if (answered instanceof Error) {
      throw answered;
    }
    return answered;
  }),
  close: mock(async () => undefined),
  kind,
});

const freshnessWith = (head = '2026-01-01T00:00:00Z', inside = true): FreshnessDependencies => {
  let clock = 0;
  return {
    executor: (async (spec: { readonly args: readonly string[] }) => ({
      code: spec.args[0] === 'rev-parse' && !inside ? 128 : 0,
      stderr: '',
      stdout: spec.args[0] === 'log' ? `${head}\n` : spec.args[0] === 'rev-parse' ? 'true\n' : '',
    })) as unknown as CommandExecutor,
    now: () => clock,
    sleep: async (milliseconds: number) => {
      clock += milliseconds;
    },
    statMtimeMs: async () => null,
  };
};

const jobReply = (
  call: KnowledgeBaseBackendCall,
  state = 'succeeded',
): KnowledgeBaseBackendResult =>
  backendText(call.args.status === true ? `{"state":"${state}"}` : '{"state":"queued"}');

const toolsTable =
  (tool: string, text: string | ((call: KnowledgeBaseBackendCall) => string)) =>
  (call: KnowledgeBaseBackendCall): KnowledgeBaseBackendResult =>
    call.tool === tool
      ? backendText(typeof text === 'function' ? text(call) : text)
      : backendError(`unexpected tool: ${call.tool}`);

test('read classifies targets deterministically', () => {
  expect(readTargetShape('https://example.com')).toBe('url');
  expect(readTargetShape('http://example.com')).toBe('url');
  expect(readTargetShape('12345')).toBe('pid');
  expect(readTargetShape('/repo/file.ts')).toBe('file');
  expect(readTargetShape('repo.src.symbol')).toBe('symbol');
  expect(readTargetShape('Safari')).toBe('process');
});

test('read returns a bounded numbered text fragment for text files', async () => {
  const content = ['one', 'two', 'three', 'four', 'five'].join('\n');
  const headPaths: string[] = [];
  const envelope = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    headReader: mock(async (path: string) => {
      headPaths.push(path);
      return 'plain text head';
    }),
    queries: [],
    readFile: mock(async () => content),
    root: '/repo',
    target: '/repo/file.ts:2-3',
    transport: null,
  });
  expect(headPaths).toEqual(['/repo/file.ts']);
  expect(envelope).toMatchObject({ found: true, source: 'file', status: 'found', verb: 'read' });
  expect(envelope.results[0]).toEqual({
    detail: '2|two\n3|three',
    kind: 'text',
    location: '/repo/file.ts:2-3',
    name: '/repo/file.ts',
  });
  expect(
    knowledgeBaseRead({
      allowedRoots: ['/repo'],
      executor: executorFor(''),
      headReader: mock(async () => 'x'),
      queries: [],
      readFile: mock(async () => ''),
      root: '/repo',
      target: '/outside/file.ts',
      transport: null,
    }),
  ).rejects.toThrow('outside the approved root');
});

test('read states the fragment position and file length so a working-tree edit can be verified', async () => {
  // The production change this encodes: the read receipt named only "a bounded text fragment", so a
  // caller could not tell which lines of how many it had seen and fell back to grepping the file.
  const content = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join('\n');
  const readFor = (target: string) =>
    knowledgeBaseRead({
      allowedRoots: ['/repo'],
      executor: executorFor(''),
      headReader: mock(async () => 'plain text head'),
      queries: [],
      readFile: mock(async () => content),
      root: '/repo',
      target,
      transport: null,
    });
  const whole = await readFor('/repo/file.ts');
  expect(whole.results[0]).toMatchObject({ location: '/repo/file.ts:1-12' });
  expect(whole.attempts.at(-1)).toEqual({
    command: 'read /repo/file.ts:1-12',
    detail: 'Bounded text fragment read from the working tree (1-12 of 12 lines).',
    status: 'found',
    strategy: 'read:file',
  });
  const clamped = await readFor('/repo/file.ts:5-99');
  expect(clamped.results[0]).toMatchObject({ location: '/repo/file.ts:5-12' });
  expect(clamped.attempts.at(-1)).toMatchObject({
    detail: 'Bounded text fragment read from the working tree (5-12 of 12 lines).',
    strategy: 'read:file',
  });
});

test('read enumerates a directory instead of routing it through the binary router', async () => {
  const statsFor = (path: string): { isDirectory: () => boolean; mtimeMs: number; size: number } =>
    path === '/repo/src/needle.ts'
      ? { isDirectory: () => false, mtimeMs: 5, size: 12 }
      : { isDirectory: () => true, mtimeMs: 6, size: 4096 };
  statMock.mockImplementation((async (path: string) => statsFor(path)) as typeof realFs.stat);
  readdirMock.mockImplementation((async () => [
    { isDirectory: () => true, name: 'nested' },
    { isDirectory: () => false, name: 'needle.ts' },
  ]) as unknown as typeof realFs.readdir);
  let envelope: Awaited<ReturnType<typeof knowledgeBaseRead>> | undefined;
  try {
    envelope = await knowledgeBaseRead({
      allowedRoots: ['/repo'],
      executor: executorFor(''),
      headReader: mock(async () => 'x'),
      queries: [],
      readFile: mock(async () => ''),
      root: '/repo',
      target: '/repo/src',
      transport: null,
    });
  } finally {
    statMock.mockImplementation(realFs.stat);
    readdirMock.mockImplementation(realFs.readdir);
  }
  expect(envelope).toMatchObject({ found: true, source: 'file', status: 'found' });
  expect(envelope?.attempts.map((attempt) => attempt.strategy)).toContain('read:directory');
  expect(envelope?.attempts.map((attempt) => attempt.strategy)).not.toContain(
    'binary-gate:classify',
  );
  expect(envelope?.results.map((result) => result.name)).toEqual(['needle.ts', 'nested']);
  expect(envelope?.results[0]).toEqual({
    detail: 'file 12 bytes, modified 1970-01-01T00:00:00.005Z',
    kind: 'file',
    location: '/repo/src/needle.ts',
    name: 'needle.ts',
  });
  expect(envelope?.results[1]?.detail).toContain('directory');
});

test('read truncates a long directory listing and says so in the caveats', async () => {
  statMock.mockImplementation((async (path: string) => ({
    isDirectory: () => path === '/repo/src',
    mtimeMs: 0,
    size: 1,
  })) as typeof realFs.stat);
  readdirMock.mockImplementation((async () =>
    Array.from({ length: directoryEntryLimit + 5 }, (_unused, index) => ({
      isDirectory: () => false,
      name: `entry-${String(index).padStart(4, '0')}.ts`,
    }))) as unknown as typeof realFs.readdir);
  let envelope: Awaited<ReturnType<typeof knowledgeBaseRead>> | undefined;
  try {
    envelope = await knowledgeBaseRead({
      allowedRoots: ['/repo'],
      executor: executorFor(''),
      headReader: mock(async () => 'x'),
      queries: [],
      readFile: mock(async () => ''),
      root: '/repo',
      target: '/repo/src',
      transport: null,
    });
  } finally {
    statMock.mockImplementation(realFs.stat);
    readdirMock.mockImplementation(realFs.readdir);
  }
  expect(envelope?.results).toHaveLength(directoryEntryLimit);
  expect(envelope?.reliability.caveats[0]).toContain(
    `Directory listing truncated to ${directoryEntryLimit} of ${directoryEntryLimit + 5} entries.`,
  );
});

test('read reports unavailable entry metadata when a stat fails', async () => {
  statMock.mockImplementation((async (path: string) => {
    if (path === '/repo/src') {
      return { isDirectory: () => true, mtimeMs: 0, size: 4096 };
    }
    throw new Error('EACCES');
  }) as typeof realFs.stat);
  readdirMock.mockImplementation((async () => [
    { isDirectory: () => false, name: 'locked.ts' },
  ]) as unknown as typeof realFs.readdir);
  let envelope: Awaited<ReturnType<typeof knowledgeBaseRead>> | undefined;
  try {
    envelope = await knowledgeBaseRead({
      allowedRoots: ['/repo'],
      executor: executorFor(''),
      headReader: mock(async () => 'x'),
      queries: [],
      readFile: mock(async () => ''),
      root: '/repo',
      target: '/repo/src',
      transport: null,
    });
  } finally {
    statMock.mockImplementation(realFs.stat);
    readdirMock.mockImplementation(realFs.readdir);
  }
  expect(envelope?.results[0]).toEqual({
    detail: 'entry metadata unavailable',
    kind: 'file',
    location: '/repo/src/locked.ts',
    name: 'locked.ts',
  });
});

test('read routes binary file targets through the binary router', async () => {
  const machOHead = `${String.fromCharCode(0xcf, 0xfa, 0xed, 0xfe)}binary body`;
  const executor = executorFor('', 1);
  const envelope = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor,
    headReader: mock(async () => machOHead),
    queries: ['strings'],
    readFile: mock(async () => ''),
    root: '/repo',
    target: '/repo/tool.bin',
    transport: null,
  });
  expect(envelope).toMatchObject({ source: 'binary', status: 'empty', transport: 'none' });
  expect(envelope.attempts.map((attempt) => attempt.strategy)).toContain('binary-gate:classify');
  expect(envelope.reliability.caveats).toContain('No routed stage answered the target.');
});

test('read resolves a symbol snippet through the ready index', async () => {
  const transport = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    if (call.tool === 'get_code_snippet') {
      return backendText('export const needle = 1;');
    }
    return backendError(`unexpected tool: ${call.tool}`);
  });
  const envelope = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    queries: [],
    readFile: mock(async () => ''),
    root: '/repo',
    target: 'repo.src.needle',
    transport,
  });
  expect(envelope).toMatchObject({ found: true, source: 'symbol', status: 'found' });
  expect(envelope.results[0]).toEqual({
    detail: 'export const needle = 1;',
    kind: 'symbol',
    location: null,
    name: 'repo.src.needle',
  });
});

test('read indexes once, re-checks status, and retries the requested read once', async () => {
  const statusOutputs = [notReadyStatus, readyStatus];
  const calls: string[] = [];
  const transport = fakeTransport((call) => {
    calls.push(call.tool);
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(statusOutputs.shift() ?? readyStatus);
    }
    if (call.tool === 'index_repository') {
      return jobReply(call);
    }
    if (call.tool === 'get_code_snippet') {
      return backendText('snippet body');
    }
    return backendError(`unexpected tool: ${call.tool}`);
  });
  const envelope = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    freshness: freshnessWith(),
    queries: [],
    readFile: mock(async () => ''),
    root: '/repo',
    target: 'repo.src.needle',
    transport,
  });
  expect(calls).toEqual([
    'list_projects',
    'index_status',
    'index_repository',
    'index_repository',
    'index_status',
    'get_code_snippet',
  ]);
  expect(envelope).toMatchObject({ found: true, source: 'symbol' });
  expect(envelope.reliability).toMatchObject({ fallbackReason: null, refreshed: true });
});

test('read reports a missing snippet as empty and a missing transport as an error', async () => {
  const transport = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    if (call.tool === 'get_code_snippet') {
      return backendError('function not found');
    }
    return backendError(`unexpected tool: ${call.tool}`);
  });
  const empty = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    queries: [],
    readFile: mock(async () => ''),
    root: '/repo',
    target: 'repo.src.missing',
    transport,
  });
  expect(empty).toMatchObject({ ok: true, status: 'empty' });
  expect(empty.next).toEqual([
    'search <approved-root> repo.src.missing to find the exact qualified name.',
  ]);
  const noTransport = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    queries: [],
    readFile: mock(async () => ''),
    root: '/repo',
    target: 'repo.src.needle',
    transport: null,
  });
  expect(noTransport).toMatchObject({ ok: false, status: 'error', transport: 'none' });
});

test('read routes explicit URL targets through the running-app-free website row', async () => {
  const executor = executorFor('<html>page body</html>');
  const envelope = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor,
    queries: [],
    readFile: mock(async () => ''),
    root: '/repo',
    target: 'https://example.com',
    transport: null,
  });
  expect(envelope).toMatchObject({ found: true, source: 'binary', status: 'found' });
  expect(envelope.results[0]).toMatchObject({ detail: '<html>page body</html>', kind: 'binary' });
});

test('read reports symbol errors for a failed project list and a missing index', async () => {
  const failing = fakeTransport(() => new Error('backend exploded'));
  const listed = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    queries: [],
    readFile: mock(async () => ''),
    root: '/repo',
    target: 'repo.src.needle',
    transport: failing,
  });
  expect(listed).toMatchObject({ ok: false, status: 'error' });
  expect(listed.reliability.caveats).toContain('Backend project list unavailable.');
  const empty = fakeTransport(
    toolsTable('list_projects', 'projects: 0  (cols: name root_path branch)\ntotal: 0'),
  );
  const unmatched = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    queries: [],
    readFile: mock(async () => ''),
    root: '/repo',
    target: 'repo.src.needle',
    transport: empty,
  });
  expect(unmatched).toMatchObject({ ok: false, status: 'error' });
  expect(unmatched.next).toEqual([
    'search <approved-root> repo.src.needle to locate the symbol first.',
  ]);
  expect(
    knowledgeBaseRead({
      allowedRoots: ['/repo'],
      executor: executorFor(''),
      queries: [],
      readFile: mock(async () => ''),
      root: '/repo',
      target: '   ',
      transport: null,
    }),
  ).rejects.toThrow('Read target is required');
});

test('read refreshes a stale ready index before reading the symbol', async () => {
  const calls: string[] = [];
  const transport = fakeTransport((call) => {
    calls.push(call.tool);
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    if (call.tool === 'index_repository') {
      return jobReply(call);
    }
    return call.tool === 'get_code_snippet'
      ? backendText('snippet body')
      : backendError(`unexpected tool: ${call.tool}`);
  });
  const envelope = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    freshness: freshnessWith('2099-01-01T00:00:00Z'),
    queries: [],
    readFile: mock(async () => ''),
    root: '/repo',
    target: 'repo.src.needle',
    transport,
  });
  expect(calls).toEqual([
    'list_projects',
    'index_status',
    'index_repository',
    'index_repository',
    'index_status',
    'get_code_snippet',
  ]);
  expect(envelope.reliability).toMatchObject({ fallbackReason: null, refreshed: true });
});

test('read reports indexing failure and a failed readiness re-check', async () => {
  const failingIndex: typeof projectsTable = projectsTable;
  const indexer = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(failingIndex);
    }
    if (call.tool === 'index_status') {
      return backendText(notReadyStatus);
    }
    if (call.tool === 'index_repository') {
      return backendError('indexing denied');
    }
    return backendError(`unexpected tool: ${call.tool}`);
  });
  const failed = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    freshness: freshnessWith(),
    queries: [],
    readFile: mock(async () => ''),
    root: '/repo',
    target: 'repo.src.needle',
    transport: indexer,
  });
  expect(failed).toMatchObject({ ok: false, status: 'error' });
  expect(failed.reliability).toMatchObject({ fallbackReason: 'refresh-failed', refreshed: false });
  expect(failed.reliability.caveats.join(' ')).toContain('indexing denied');
  const rechecking = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(notReadyStatus);
    }
    if (call.tool === 'index_repository') {
      return jobReply(call);
    }
    return backendError(`unexpected tool: ${call.tool}`);
  });
  const rechecked = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    freshness: freshnessWith(),
    queries: [],
    readFile: mock(async () => ''),
    root: '/repo',
    target: 'repo.src.needle',
    transport: rechecking,
  });
  expect(rechecked).toMatchObject({ ok: false, status: 'error' });
  expect(rechecked.reliability.caveats).toContain(
    'Index not ready after indexing and the readiness re-check.',
  );
});

test('explicit URL targets route through the binary router with found evidence', async () => {
  const envelope = await knowledgeBaseRead({
    allowedRoots: ['https://example.com'],
    executor: executorFor('<html>needle build artifact</html>'),
    queries: ['needle'],
    readFile: mock(async () => ''),
    root: 'https://example.com',
    target: 'https://example.com',
    transport: null,
  });
  expect(envelope.found).toBeTrue();
  expect(envelope.source).toBe('binary');
  expect(envelope.reliability.backend).toBe('binary router');
  expect(envelope.results[0]).toMatchObject({
    kind: 'binary',
    location: 'https://example.com',
  });
  expect(
    envelope.attempts.some((attempt) => attempt.strategy === 'binary-route:website:fetch'),
  ).toBeTrue();
});
