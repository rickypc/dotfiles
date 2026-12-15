import { expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';
import * as realOs from 'node:os';
import * as realBinaryRouter from '../../../utils/binary/router.js';
import * as realSearchFallback from '../../../utils/local-rag/search-fallback.js';
import type {
  LocalRagBackendCall,
  LocalRagBackendResult,
  LocalRagTransport,
} from '../../../utils/local-rag/transport.js';
import * as realTransport from '../../../utils/local-rag/transport.js';
import * as realProcess from '../../../utils/process.js';

mock.module('node:crypto', () => realCrypto);
mock.module('node:os', () => realOs);
mock.module('./binary-router.js', () => realBinaryRouter);
mock.module('./process.js', () => realProcess);
mock.module('./local-rag-transport.js', () => realTransport);
mock.module('./search-fallback.js', () => realSearchFallback);

// One shared filesystem boundary for the whole suite, registered before any system under test.
await import('./fs-mock.js');

const { assertAllowedLocalRagRoot } = await import('../../../utils/local-rag/envelope.js');
const {
  parseIndexStatus,
  parseListProjects,
  parseSearchCode,
  parseSearchGraph,
  localRagProjectForRoot,
  resolveLocalRagIndex,
} = await import('../../../utils/local-rag/status-parser.js');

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

const backendError = (text: string): LocalRagBackendResult => ({
  error: text,
  isError: true,
  text,
});

const backendText = (text: string): LocalRagBackendResult => ({
  error: null,
  isError: false,
  text,
});

const fakeTransport = (
  handler: (call: LocalRagBackendCall) => LocalRagBackendResult | Error,
  kind: 'cli' | 'mcp' = 'mcp',
): LocalRagTransport => ({
  call: mock(async (call: LocalRagBackendCall) => {
    const answered = handler(call);
    if (answered instanceof Error) {
      throw answered;
    }
    return answered;
  }),
  close: mock(async () => undefined),
  kind,
});

const toolsTable =
  (tool: string, text: string | ((call: LocalRagBackendCall) => string)) =>
  (call: LocalRagBackendCall): LocalRagBackendResult =>
    call.tool === tool
      ? backendText(typeof text === 'function' ? text(call) : text)
      : backendError(`unexpected tool: ${call.tool}`);

test('parses the project list, index status, and result tables', () => {
  expect(parseListProjects(projectsTable)).toEqual([
    { branch: 'main', name: 'repo', rootPath: '/repo' },
    { branch: 'main', name: 'nested', rootPath: '/repo/nested' },
    { branch: 'main', name: 'spaced', rootPath: '/repo/with space' },
  ]);
  expect(parseListProjects('projects: 0  (cols: name root_path branch)\ntotal: 0')).toEqual([]);
  expect(parseIndexStatus(readyStatus)).toEqual({
    indexedAt: '2026-09-25T08:22:24Z',
    ready: true,
    rootPath: '/repo',
  });
  expect(parseIndexStatus(notReadyStatus).ready).toBeFalse();
  expect(parseSearchGraph(graphTable)).toEqual({
    hasMore: false,
    rows: [
      {
        file: 'src/needle.ts',
        label: 'Function',
        lines: '10-20',
        qn: 'repo.src.needle',
        rank: '-1.0',
      },
      {
        file: 'src/unrelated.ts',
        label: 'Function',
        lines: '1-2',
        qn: 'repo.src.unrelated',
        rank: '-2.0',
      },
    ],
  });
  expect(parseSearchGraph(twoSymbolGraphTable).hasMore).toBeTrue();
  expect(parseSearchCode(codeTable)).toEqual({
    hasMore: false,
    rows: [
      {
        file: 'src/needle.ts',
        label: 'Function',
        lines: '10-20',
        qn: 'repo.src.needle',
        rank: '',
      },
    ],
  });
});

test('resolves a project only from an explicit indexed-root mapping', () => {
  const projects = parseListProjects(projectsTable);
  expect(localRagProjectForRoot('/repo/src', projects)).toBe('repo');
  expect(localRagProjectForRoot('/repo/nested', projects)).toBe('nested');
  expect(() => localRagProjectForRoot('/other', projects)).toThrow('explicit indexed root');
  const duplicated = [...projects, { branch: 'main', name: 'twin', rootPath: '/repo/nested' }];
  expect(() => localRagProjectForRoot('/repo/nested/a.ts', duplicated)).toThrow(
    'Multiple local-rag projects',
  );
  expect(() => assertAllowedLocalRagRoot('/other', ['/repo'])).toThrow('not allowed');
  expect(() => assertAllowedLocalRagRoot('/repo/', ['/repo'])).not.toThrow();
});

test('resolveLocalRagIndex maps the root and reports resolution failures', async () => {
  const transport = fakeTransport(toolsTable('list_projects', projectsTable));
  expect(resolveLocalRagIndex(transport, '/repo/src')).resolves.toEqual({
    attempt: expect.objectContaining({ status: 'found' }),
    index: 'repo',
  });
  const failing = fakeTransport(
    toolsTable('list_projects', 'projects: 0  (cols: name root_path branch)\ntotal: 0'),
  );
  expect(resolveLocalRagIndex(failing, '/repo')).resolves.toEqual({
    attempt: expect.objectContaining({ status: 'error' }),
    index: null,
  });
});

test('parsers skip malformed rows instead of trusting partial tokens', () => {
  expect(parseListProjects('projects: 1  (cols: name root_path branch)\n  ""\ntotal: 0')).toEqual(
    [],
  );
  expect(parseSearchGraph('no table in this answer')).toEqual({ hasMore: false, rows: [] });
  expect(parseSearchGraph('results: 1  (cols: qn label file lines rank)\n  a b\n')).toEqual({
    hasMore: false,
    rows: [],
  });
  expect(parseSearchCode('results: 1  (cols: qn label file lines)\n  a b\n')).toEqual({
    hasMore: false,
    rows: [],
  });
});
