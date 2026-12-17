import { expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realOs from 'node:os';
import { homedir, tmpdir } from 'node:os';
import * as realBinaryRouter from '../../../utils/knowledge-base/binary/router.js';
import type { SearchAttempt } from '../../../utils/knowledge-base/search-fallback.js';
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
await import('../../helper/fs-mock.js');
const { knowledgeBaseDiscover, stagedSpillPath } = await import(
  '../../../utils/knowledge-base/pipeline.js'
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

const graphTable = [
  'results: 2  (cols: qn label file lines rank)',
  '  repo.src.needle Function src/needle.ts 10-20 -1.0',
  '  repo.src.unrelated Function src/unrelated.ts 1-2 -2.0',
  'total: 2',
  'has_more: false',
  '',
].join('\n');

const rankedOrder = (output: string): string =>
  output
    .split('\n')
    .sort((left, right) => left.localeCompare(right))
    .join('\n');

const emptyGraphTable = 'results: 0  (cols: qn label file lines rank)\ntotal: 0\nhas_more: false\n';

const twoSymbolGraphTable = [
  'results: 2  (cols: qn label file lines rank)',
  '  repo.src.needle Function src/needle.ts 10-20 -1.0',
  '  repo.src.thread Function src/thread.ts 5-9 -2.0',
  'total: 2',
  'has_more: true',
  '',
].join('\n');

const codeTable = [
  'results: 1  (cols: qn label file lines matches matches_omitted in out)',
  '  repo.src.needle Function src/needle.ts 10-20 12 0 1 0',
  'directories: 2  (cols: dir hits)',
  '  src/ 3',
  '  tests/ 1',
  'total_results: 1',
  'has_more: false',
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

const probeAttempt: SearchAttempt = {
  command: 'codebase-memory-mcp (stdio MCP)',
  detail: 'MCP stdio transport is primary and available (list_projects answered).',
  status: 'found',
  strategy: 'transport-probe',
};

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

test('search answers from the graph stage with located results and reliability', async () => {
  const transport = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    if (call.tool === 'search_graph') {
      return backendText(graphTable);
    }
    return backendError(`unexpected tool: ${call.tool}`);
  });
  const envelope = await knowledgeBaseDiscover({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    probe: probeAttempt,
    query: 'needle thread',
    root: '/repo',
    transport,
  });
  expect(envelope).toMatchObject({
    found: true,
    ok: true,
    source: 'graph',
    status: 'found',
    transport: 'mcp',
    verb: 'search',
  });
  expect(envelope.query.index).toBe('repo');
  expect(envelope.reliability.indexedAt).toBe('2026-09-25T08:22:24Z');
  expect(envelope.reliability.caveats).toContain(
    'The indexed snapshot may differ from the working tree.',
  );
  expect(envelope.results).toEqual([
    {
      detail: 'Function rank -1.0',
      kind: 'symbol',
      location: 'src/needle.ts:10-20',
      name: 'repo.src.needle',
    },
    {
      detail: 'Function rank -2.0',
      kind: 'symbol',
      location: 'src/unrelated.ts:1-2',
      name: 'repo.src.unrelated',
    },
  ]);
  expect(envelope.attempts.map((attempt) => attempt.strategy)).toEqual([
    'transport-probe',
    'resolve-index',
    'index-status',
    'search-graph',
    'search-code',
    'rg-literal',
    'rg-literal-ignore-case',
    'rg-files',
  ]);
  expect(envelope.next).toEqual(['read <approved-root> <qualified-name> for one snippet']);
});

test('private KB local-only mode searches files without resolving a project index', async () => {
  const transport = fakeTransport(() => new Error('Private KB search must not call the backend.'));
  const gateRunner = mock(async () => ({ attempts: [], found: false, output: '' }));
  const envelope = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/kb'],
      discoveryMode: 'private-kb-local',
      executor: executorFor('/kb/concept.md:1: Snowflake'),
      probe: probeAttempt,
      query: 'Snowflake',
      root: '/kb',
      transport,
    },
    gateRunner,
  );

  expect(envelope).toMatchObject({
    found: true,
    query: { index: null, root: '/kb' },
    reliability: {
      backend: null,
      caveats: [],
      note: 'Private KB local-only search.',
    },
    source: 'fallback',
    status: 'found',
    transport: 'none',
  });
  expect(envelope.attempts).toContainEqual({
    command: 'resolve-index',
    detail: 'Skipped: private KB local-only mode searches the configured KB root directly.',
    status: 'skipped',
    strategy: 'resolve-index',
  });
  expect(transport.call).not.toHaveBeenCalled();
  expect(gateRunner).toHaveBeenCalledTimes(1);
});

test('search falls through to one compact code search after an empty graph answer', async () => {
  const calls: KnowledgeBaseBackendCall[] = [];
  const transport = fakeTransport((call) => {
    calls.push(call);
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    if (call.tool === 'search_graph') {
      return backendText(emptyGraphTable);
    }
    if (call.tool === 'search_code') {
      return backendText(codeTable);
    }
    return backendError(`unexpected tool: ${call.tool}`);
  });
  const envelope = await knowledgeBaseDiscover({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    query: 'zebra animal',
    root: '/repo',
    transport,
  });
  expect(envelope.source).toBe('code');
  expect(envelope.results).toEqual([
    {
      detail: 'Function',
      kind: 'symbol',
      location: 'src/needle.ts:10-20',
      name: 'repo.src.needle',
    },
  ]);
  expect(calls.filter((call) => call.tool === 'search_graph')).toHaveLength(1);
  expect(calls.filter((call) => call.tool === 'search_code')).toEqual([
    {
      args: { limit: 8, mode: 'compact', pattern: 'zebra animal', project: 'repo' },
      tool: 'search_code',
    },
  ]);
});

test.each([
  { query: 'needle', title: 'a single token' },
  { query: 'needle thread', title: 'several tokens' },
])('$title goes to one graph search with the query and a native limit of 8', async ({ query }) => {
  const calls: KnowledgeBaseBackendCall[] = [];
  const transport = fakeTransport((call) => {
    calls.push(call);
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
    query,
    root: '/repo',
    transport,
  });
  expect(calls.filter((call) => call.tool === 'search_graph')).toEqual([
    { args: { limit: 8, project: 'repo', query }, tool: 'search_graph' },
  ]);
  expect(calls.some((call) => call.tool === 'search_code')).toBeFalse();
  expect(envelope.source).toBe('graph');
  expect(envelope.results.map((result) => result.name)).toEqual([
    'repo.src.needle',
    'repo.src.unrelated',
  ]);
});

test('markdown section rows become section results with a path and line range', async () => {
  const sectionTable = [
    'results: 1  (cols: qn label file lines rank)',
    '  repo.docs.guide.Install Section docs/guide.md 12-30 -3.5',
    'total: 1',
    'has_more: false',
    '',
  ].join('\n');
  const transport = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    return call.tool === 'search_graph'
      ? backendText(sectionTable)
      : backendError(`unexpected tool: ${call.tool}`);
  });
  const envelope = await knowledgeBaseDiscover({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    query: 'install guide',
    root: '/repo',
    transport,
  });
  expect(envelope.results).toEqual([
    {
      detail: 'Section rank -3.5',
      kind: 'section',
      location: 'docs/guide.md:12-30',
      name: 'repo.docs.guide.Install',
    },
  ]);
});

test('indexed graph and code errors fall back with an error caveat', async () => {
  const transport = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    if (call.tool === 'search_graph' || call.tool === 'search_code') {
      return backendError(`${call.tool} failed`);
    }
    return backendError(`unexpected tool: ${call.tool}`);
  });
  const envelope = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      executor: executorFor('/repo/found.ts:3:needle located'),
      query: 'needle thread',
      root: '/repo',
      transport,
    },
    async () => gateReceipt(false),
  );

  expect(envelope.source).toBe('fallback');
  expect(envelope.reliability.caveats).toContain(
    'Indexed discovery errored; answered from the local staged fallback.',
  );
  expect(envelope.results[0]?.detail).toBe('needle located');
});

test('search rejects invalid roots and blank queries before contacting the backend', async () => {
  const transport = fakeTransport(() => backendError('unexpected call'));
  expect(
    knowledgeBaseDiscover({
      allowedRoots: ['/repo'],
      executor: executorFor(''),
      query: 'needle',
      root: '/other',
      transport,
    }),
  ).rejects.toThrow('not allowed');
  expect(
    knowledgeBaseDiscover({
      allowedRoots: ['/repo'],
      executor: executorFor(''),
      query: '   ',
      root: '/repo',
      transport,
    }),
  ).rejects.toThrow('Search query is required');
  expect(transport.call).not.toHaveBeenCalled();
});

test('search redacts backend storage paths from every envelope surface', async () => {
  const leak = `${homedir()}<backend-store>/shadow/worktree`;
  const transport = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    if (call.tool === 'search_graph') {
      return backendText(
        `results: 1  (cols: qn label file lines rank)\n  repo.src.needle Function src/needle.ts 1-2 -1.0\ntotal: 1\n${leak}`,
      );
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
  const serialized = JSON.stringify(envelope);
  expect(serialized).not.toContain('.cache/codebase-memory-mcp');
  expect(serialized).toContain('<backend-store>');
});

test('search records a transport failure when the project list throws', async () => {
  const transport = fakeTransport(() => new Error('backend exploded'));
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
  expect(envelope.attempts[0]).toMatchObject({ status: 'error', strategy: 'resolve-index' });
  expect(envelope.reliability.caveats).toContain(
    'Backend project list unavailable; answered from the local staged fallback.',
  );
  expect(envelope.source).toBe('fallback');
});

test('search reports indexed errors and answers from the fallback', async () => {
  const transport = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    return backendError('backend refused');
  });
  const envelope = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      executor: executorFor('/repo/found.ts:3:needle located'),
      query: 'needle thread',
      root: '/repo',
      transport,
    },
    async () => gateReceipt(false),
  );
  expect(envelope.attempts.map((attempt) => attempt.strategy)).toEqual([
    'resolve-index',
    'index-status',
    'search-graph',
    'search-code',
    'rg-token:needle',
    'rg-token:thread',
    'binary-gate:classify',
  ]);
  expect(envelope.reliability.caveats).toContain(
    'Indexed discovery errored; answered from the local staged fallback.',
  );
  expect(envelope.source).toBe('fallback');
});

test.each([
  {
    caveat: 'Graph results truncated by the search limit.',
    graph: twoSymbolGraphTable,
    source: 'graph',
    title: 'graph stage',
  },
  {
    caveat: 'Code results truncated by the search limit.',
    graph: emptyGraphTable,
    source: 'code',
    title: 'code stage',
  },
])('search records the truncation caveat of the $title', async ({ caveat, graph, source }) => {
  const truncatedCode = codeTable.replace('has_more: false', 'has_more: true');
  const transport = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    if (call.tool === 'search_graph') {
      return backendText(graph);
    }
    if (call.tool === 'search_code') {
      return backendText(truncatedCode);
    }
    return backendError(`unexpected tool: ${call.tool}`);
  });
  const envelope = await knowledgeBaseDiscover({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    query: 'zebra animal',
    root: '/repo',
    transport,
  });
  expect(envelope.source).toBe(source);
  expect(envelope.reliability.caveats).toContain(caveat);
});

test('search keeps the connection receipt empty when every trace errors', async () => {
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
    return backendError('function not found');
  });
  const envelope = await knowledgeBaseDiscover({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    query: 'needle thread',
    root: '/repo',
    transport,
  });
  expect(envelope.source).toBe('graph');
  expect(envelope.results.some((result) => result.kind === 'connection')).toBeFalse();
  expect(
    envelope.attempts.filter((attempt) => attempt.strategy.startsWith('connect:')),
  ).toHaveLength(4);
});

test('search falls back locally when a ready index has zero hits', async () => {
  const emptyResults = 'results: 0  (cols: qn label file lines rank)\ntotal: 0\nhas_more: false\n';
  const emptyCode =
    'results: 0  (cols: qn label file lines matches matches_omitted in out)\ndirectories: 0  (cols: dir hits)\ntotal_results: 0\nhas_more: false\n';
  const transport = fakeTransport((call) => {
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    return backendText(call.tool === 'search_graph' ? emptyResults : emptyCode);
  });
  const envelope = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      executor: executorFor('/repo/needle.ts:2:needle here'),
      query: 'needle thread',
      root: '/repo',
      transport,
    },
    async () => gateReceipt(false),
  );
  expect(envelope).toMatchObject({ found: true, source: 'fallback', status: 'found' });
  expect(envelope.attempts.map((attempt) => attempt.strategy)).toEqual([
    'resolve-index',
    'index-status',
    'search-graph',
    'search-code',
    'rg-token:needle',
    'rg-token:thread',
    'binary-gate:classify',
  ]);
});

test('search suggests restoring the transport only when nothing was found', async () => {
  const envelope = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      executor: executorFor('', 1),
      query: 'needle',
      root: '/repo',
      transport: null,
    },
    async () => gateReceipt(false),
  );
  expect(envelope).toMatchObject({ found: false, status: 'empty' });
  expect(envelope.next).toEqual(['Restore the backend transport for indexed discovery.']);
});

test('the staged fallback enforces slot budgets and spills the full output', async () => {
  const output = Array.from(
    { length: 30 },
    (_, index) => `/repo/big/file-${index}.ts:${index}:${'x'.repeat(300)}`,
  ).join('\n');
  const spillWrites: Array<{ readonly content: string; readonly path: string }> = [];
  const envelope = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      executor: executorFor(output),
      query: 'needle',
      root: '/repo',
      spillWrite: async (path, content) => {
        spillWrites.push({ content, path });
      },
      transport: fakeTransport(() => backendError('no backend')),
    },
    async () => gateReceipt(false),
  );
  expect(envelope.source).toBe('fallback');
  expect(envelope.results).toHaveLength(8);
  for (const result of envelope.results) {
    expect((result.detail ?? '').length).toBeLessThanOrEqual(200);
    expect(result.slot).toBe('needle');
  }
  expect(spillWrites).toHaveLength(1);
  expect(spillWrites[0]?.path).toBe(stagedSpillPath('/repo', 'needle'));
  expect(spillWrites[0]?.content).toBe(rankedOrder(output));
  expect(envelope.reliability.spillFile).toBe(stagedSpillPath('/repo', 'needle'));
});

test('a spill write failure degrades to truncated-only output with a caveat', async () => {
  const output = Array.from(
    { length: 30 },
    (_, index) => `/repo/big/file-${index}.ts:${index}:body`,
  ).join('\n');
  const envelope = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      executor: executorFor(output),
      query: 'needle',
      root: '/repo',
      spillWrite: async () => {
        throw new Error('disk full');
      },
      transport: fakeTransport(() => backendError('no backend')),
    },
    async () => gateReceipt(false),
  );
  expect(envelope.reliability.spillFile).toBeUndefined();
  expect(envelope.reliability.caveats.join('\n')).toContain('could not be spilled');
  expect(envelope.reliability.caveats.join('\n')).toContain('disk full');
  expect(envelope.results).toHaveLength(8);
});

test('the spill path is deterministic per root and query for file reuse', () => {
  expect(stagedSpillPath('/repo', 'needle')).toBe(stagedSpillPath('/repo', 'needle'));
  expect(stagedSpillPath('/repo', 'needle')).not.toBe(stagedSpillPath('/repo', 'other'));
  expect(stagedSpillPath('/repo', 'needle')).toContain(`${tmpdir()}/knowledge-base-spill-`);
  expect(stagedSpillPath('/repo', 'needle')).toContain(
    realCrypto.createHash('sha256').update('/repo\nneedle').digest('hex').slice(0, 16),
  );
});

test('the default spill writer writes the full output through Bun.write', async () => {
  const output = Array.from(
    { length: 30 },
    (_, index) => `/repo/big/f-${index}.ts:${index}:body`,
  ).join('\n');
  const bunGlobal = Bun as { write: typeof Bun.write };
  const realWrite = bunGlobal.write;
  const writes: Array<{ readonly content: string; readonly path: string }> = [];
  try {
    bunGlobal.write = ((path: string, content: string) => {
      writes.push({ content: String(content), path: String(path) });
      return Promise.resolve(0);
    }) as unknown as typeof Bun.write;
    const envelope = await knowledgeBaseDiscover(
      {
        allowedRoots: ['/repo'],
        executor: executorFor(output),
        query: 'needle',
        root: '/repo',
        transport: fakeTransport(() => backendError('no backend')),
      },
      async () => gateReceipt(false),
    );
    expect(envelope.reliability.spillFile).toBe(stagedSpillPath('/repo', 'needle'));
    expect(writes).toEqual([
      { content: rankedOrder(output), path: stagedSpillPath('/repo', 'needle') },
    ]);
  } finally {
    bunGlobal.write = realWrite;
  }
});

test('the fallback answers from file names when every content slot misses', async () => {
  const executor = mock(async (spec: { readonly args: readonly string[] }) => {
    if (spec.args[0] === '--files') {
      return { code: 0, stderr: '', stdout: '/repo/needle-file.ts\n/repo/other.ts' };
    }
    return { code: 1, stderr: '', stdout: '' };
  }) as unknown as CommandExecutor;
  const envelope = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      executor,
      query: 'needle-file',
      root: '/repo',
      transport: fakeTransport(() => backendError('no backend')),
    },
    async () => gateReceipt(false),
  );
  expect(envelope.found).toBeTrue();
  expect(envelope.source).toBe('fallback');
  expect(envelope.results[0]).toMatchObject({ kind: 'file', location: '/repo/needle-file.ts' });
  expect(envelope.results[0].slot).toBeUndefined();
});

test('a connection needs two named symbols that match the query', async () => {
  const calls: KnowledgeBaseBackendCall[] = [];
  const mixed = [
    'results: 3  (cols: qn label file lines rank)',
    '  repo.docs.Needle Section docs/needle.md 1-5 -1.0',
    '  repo.src.needle Function src/needle.ts 10-20 -2.0',
    '  repo.src.other Function src/other.ts 1-2 -3.0',
    'total: 3',
    'has_more: false',
    '',
  ].join('\n');
  const transport = fakeTransport((call) => {
    calls.push(call);
    if (call.tool === 'list_projects') {
      return backendText(projectsTable);
    }
    if (call.tool === 'index_status') {
      return backendText(readyStatus);
    }
    return call.tool === 'search_graph' ? backendText(mixed) : backendError('no trace');
  });
  const envelope = await knowledgeBaseDiscover({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    query: 'needle thread',
    root: '/repo',
    transport,
  });
  expect(calls.some((call) => call.tool === 'trace_path')).toBeFalse();
  expect(envelope.results.map((result) => result.kind)).toEqual(['section', 'symbol', 'symbol']);
});

test('the connection result keeps one compact line per traced direction', async () => {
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
    return backendText(`callers:\n  ${'z'.repeat(400)}\n`);
  });
  const envelope = await knowledgeBaseDiscover({
    allowedRoots: ['/repo'],
    executor: executorFor(''),
    query: 'needle thread',
    root: '/repo',
    transport,
  });
  const connection = envelope.results.find((result) => result.kind === 'connection');
  const lines = (connection?.detail ?? '').split('\n');
  expect(lines).toHaveLength(4);
  for (const line of lines) {
    expect(line.length).toBeLessThanOrEqual(160);
  }
  expect(lines[0]).toStartWith('repo.src.needle inbound: callers: zzz');
  expect(envelope.results).toHaveLength(3);
});

test('a ranked line without an absolute path stays out of the budgeted results', async () => {
  const envelope = await knowledgeBaseDiscover(
    {
      allowedRoots: ['/repo'],
      executor: executorFor('rel/path.ts:3:needle here\n/repo/abs.ts:4:needle there'),
      query: 'needle',
      root: '/repo',
      transport: fakeTransport(() => backendError('no backend')),
    },
    async () => gateReceipt(false),
  );
  expect(envelope.results.map((result) => result.location)).toEqual(['/repo/abs.ts:4']);
});
