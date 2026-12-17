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
const { realFs, statMock } = await import('../../helper/fs-mock.js');
const { knowledgeBaseDiscover } = await import('../../../utils/knowledge-base/pipeline.js');
const { knowledgeBaseRead } = await import('../../../utils/knowledge-base/read-target.js');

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

const graphTable = [
  'results: 2  (cols: qn label file lines rank)',
  '  repo.src.needle Function src/needle.ts 10-20 -1.0',
  '  repo.src.unrelated Function src/unrelated.ts 1-2 -2.0',
  'total: 2',
  'has_more: false',
  '',
].join('\n');

const twoSymbolGraphTable = [
  'results: 2  (cols: qn label file lines rank)',
  '  repo.src.needle Function src/needle.ts 10-20 -1.0',
  '  repo.src.thread Function src/thread.ts 5-9 -2.0',
  'total: 2',
  'has_more: true',
  '',
].join('\n');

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

const noMatchProjects = 'projects: 1  (cols: name root_path branch)\n  other /other main\ntotal: 1';

const gateReceipt = (found: boolean, output = '') => ({
  attempts: [
    {
      command: 'probe /repo/a.ts',
      detail: 'magic bytes: mach-o',
      status: 'found' as const,
      strategy: 'binary-gate:classify',
    },
  ],
  found,
  output,
});

test('search traces the connection between two named symbols', async () => {
  const traceArgs: string[] = [];
  const transport = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    if (call.tool === 'search_graph') {
      return backendText(twoSymbolGraphTable);
    }
    if (call.tool === 'trace_path') {
      traceArgs.push(String(call.args.project ?? ''));
      return backendText('hop: caller');
    }
    return backendError(`unexpected tool: ${call.tool}`);
  });
  const envelope = await knowledgeBaseDiscover({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    query: 'needle thread',
    root: '/repo',
    transport,
  });
  expect(envelope.source).toBe('graph');
  const connection = envelope.results.find((result) => result.kind === 'connection');
  expect(connection?.name).toBe('repo.src.needle <-> repo.src.thread');
  expect(connection?.detail).toContain('repo.src.needle inbound:');
  expect(
    envelope.attempts.filter((attempt) => attempt.strategy.startsWith('connect:')),
  ).toHaveLength(4);
  expect([...new Set(traceArgs)]).toEqual(['repo']);
  expect(envelope.reliability.caveats).toContain('Graph results truncated by the search limit.');
});

test('search tries one first index when none exists and falls back when it fails', async () => {
  const calls: string[] = [];
  const transport = fakeTransport((call) => {
    calls.push(call.tool);
    if (call.tool === 'list_projects') {
      return backendText(noMatchProjects);
    }
    return backendError('indexing denied');
  });
  const envelope = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      executor: executorFor('/repo/found.ts:3:needle located'),
      freshness: freshnessWith(),
      query: 'needle',
      root: '/repo',
      transport,
    },
    async () => gateReceipt(false),
  );
  expect(calls).toEqual(['list_projects', 'index_repository']);
  expect(envelope).toMatchObject({ found: true, source: 'fallback', status: 'found' });
  expect(envelope.reliability).toMatchObject({
    fallbackReason: 'index-create-failed',
    refreshed: false,
  });
  expect(envelope.reliability.caveats).toContain(
    'No matching project index; answered from the local staged fallback.',
  );
  expect(envelope.results[0]).toEqual({
    detail: 'needle located',
    kind: 'location',
    location: '/repo/found.ts:3',
    name: null,
    slot: 'needle',
  });
});

test('search creates the first index when none exists and answers from it', async () => {
  const calls: string[] = [];
  let created = false;
  const transport = fakeTransport((call) => {
    calls.push(call.tool);
    if (call.tool === 'index_repository') {
      created = call.args.status === true;
      return jobReply(call);
    }
    const answers: Readonly<Record<string, string>> = {
      index_status: readyStatus,
      list_projects: created ? projectsTable : noMatchProjects,
      search_graph: graphTable,
    };
    const text = answers[call.tool];
    return text === undefined ? backendError(`unexpected tool: ${call.tool}`) : backendText(text);
  });
  const envelope = await knowledgeBaseDiscover({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    freshness: freshnessWith(),
    query: 'needle thread',
    root: '/repo',
    transport,
  });
  expect(calls).toEqual([
    'list_projects',
    'index_repository',
    'index_repository',
    'list_projects',
    'index_status',
    'search_graph',
  ]);
  expect(envelope).toMatchObject({ found: true, source: 'graph' });
  expect(envelope.reliability).toMatchObject({ fallbackReason: null, refreshed: true });
});

test('search refreshes a stale ready index once and reports it refreshed', async () => {
  const calls: string[] = [];
  const transport = fakeTransport((call) => {
    calls.push(call.tool);
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_repository') {
      return jobReply(call);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    return call.tool === 'search_graph'
      ? backendText(graphTable)
      : backendError(`unexpected tool: ${call.tool}`);
  });
  const envelope = await knowledgeBaseDiscover({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    freshness: freshnessWith('2099-01-01T00:00:00Z'),
    query: 'needle thread',
    root: '/repo',
    transport,
  });
  expect(calls.filter((tool) => tool === 'index_repository')).toHaveLength(2);
  expect(calls.filter((tool) => tool === 'index_status')).toHaveLength(2);
  expect(envelope.reliability).toMatchObject({ fallbackReason: null, refreshed: true });
  expect(envelope.source).toBe('graph');
});

test('search keeps the old index and reports a refresh timeout', async () => {
  const transport = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_repository') {
      return jobReply(call, 'running');
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    return call.tool === 'search_graph'
      ? backendText(graphTable)
      : backendError(`unexpected tool: ${call.tool}`);
  });
  const envelope = await knowledgeBaseDiscover({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    freshness: freshnessWith('2099-01-01T00:00:00Z'),
    query: 'needle thread',
    root: '/repo',
    transport,
  });
  expect(envelope.source).toBe('graph');
  expect(envelope.reliability).toMatchObject({
    fallbackReason: 'refresh-timeout',
    indexedAt: '2026-09-25T08:22:24Z',
    refreshed: false,
  });
  expect(envelope.reliability.caveats.join(' ')).toContain('Index refresh did not finish');
});

test('search makes no index call for a fresh index or a non-git root', async () => {
  for (const freshness of [freshnessWith(), freshnessWith('2099-01-01T00:00:00Z', false)]) {
    const calls: string[] = [];
    const transport = fakeTransport((call) => {
      calls.push(call.tool);
      if (call.tool === 'list_projects') {
        return backendText(projectsTable);
      }
      if (call.tool === 'index_status') {
        return backendText(readyStatus);
      }
      return call.tool === 'search_graph'
        ? backendText(graphTable)
        : backendError(`unexpected tool: ${call.tool}`);
    });
    const envelope = await knowledgeBaseDiscover({
      allowedRoots: ['/repo'],
      executor: executorFor(''),
      freshness,
      query: 'needle thread',
      root: '/repo',
      transport,
    });
    expect(calls).not.toContain('index_repository');
    expect(envelope.reliability).toMatchObject({ fallbackReason: null, refreshed: false });
  }
});

test('search reports a not-ready index and still answers from the fallback', async () => {
  const transport = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(notReadyStatus);
    }
    return backendError(`unexpected tool: ${call.tool}`);
  });
  const envelope = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      executor: executorFor('/repo/found.ts:3:needle located'),
      query: 'needle',
      root: '/repo',
      transport,
    },
    async () => gateReceipt(false),
  );
  expect(envelope.source).toBe('fallback');
  expect(envelope.reliability.caveats).toContain(
    'Index not ready; answered from the local staged fallback.',
  );
});

test('search gates binary candidates and reports router evidence', async () => {
  const gate = mock(async () => gateReceipt(true, 'mach-o strings evidence'));
  const envelope = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      executor: executorFor('/repo/tool.bin'),
      query: 'tool',
      root: '/repo',
      transport: null,
    },
    gate,
  );
  expect(envelope).toMatchObject({ found: true, source: 'binary', transport: 'none' });
  expect(envelope.results[0]).toMatchObject({ detail: 'mach-o strings evidence', kind: 'binary' });
  expect(gate).toHaveBeenCalledWith(expect.anything(), {
    candidates: ['/repo/tool.bin'],
    query: 'tool',
  });
  expect(envelope.reliability.caveats).toContain(
    'No backend transport answered; answered from the local staged fallback.',
  );
  expect(envelope.next).toEqual([]);
});

test('the default freshness dependencies read file times through stat and tolerate a missing file', async () => {
  const gitExecutor = (async (spec: { readonly args: readonly string[] }) => ({
    code: 0,
    stderr: '',
    stdout:
      spec.args[0] === 'log'
        ? '2026-01-01T00:00:00Z\n'
        : spec.args[0] === 'diff'
          ? 'x.ts\n'
          : 'true\n',
  })) as unknown as CommandExecutor;
  for (const outcome of ['present', 'missing'] as const) {
    statMock.mockImplementationOnce((async () => {
      if (outcome === 'missing') {
        throw new Error('ENOENT');
      }
      return { mtimeMs: 1 };
    }) as unknown as typeof realFs.stat);
    const calls: string[] = [];
    const transport = fakeTransport((call) => {
      calls.push(call.tool);
      const answers: Readonly<Record<string, string>> = {
        index_status: readyStatus,
        list_projects: projectsTable,
        search_graph: graphTable,
      };
      const text = answers[call.tool];
      return text === undefined ? backendError(`unexpected tool: ${call.tool}`) : backendText(text);
    });
    const envelope = await knowledgeBaseDiscover({
      allowedRoots: ['/repo'],
      executor: gitExecutor,
      query: 'needle thread',
      root: '/repo',
      transport,
    });
    expect(calls).not.toContain('index_repository');
    expect(envelope.reliability.refreshed).toBe(false);
  }
  expect(statMock).toHaveBeenCalledWith('/repo/x.ts');
});

test('every envelope path carries the refreshed and fallbackReason receipt fields', async () => {
  const noTransport = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      executor: executorFor('/repo/found.ts:3:needle located'),
      query: 'needle',
      root: '/repo',
      transport: null,
    },
    async () => gateReceipt(false),
  );
  const localOnly = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      discoveryMode: 'private-kb-local',
      executor: executorFor('/repo/found.ts:3:needle located'),
      query: 'needle',
      root: '/repo',
      transport: fakeTransport(() => backendError('must not be called')),
    },
    async () => gateReceipt(false),
  );
  const missingTransport = await knowledgeBaseRead({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    queries: [],
    readFile: mock(async () => ''),
    root: '/repo',
    target: 'repo.src.needle',
    transport: null,
  });
  for (const envelope of [noTransport, localOnly, missingTransport]) {
    expect(envelope.reliability).toMatchObject({ fallbackReason: null, refreshed: false });
  }
});
