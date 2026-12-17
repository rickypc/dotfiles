import { expect, test } from 'bun:test';
import type { CommandResult } from '../../../utils/contracts.js';
import type {
  KnowledgeBaseBackendCall,
  KnowledgeBaseBackendResult,
  KnowledgeBaseTransport,
} from '../../../utils/knowledge-base/transport.js';

interface GitScript {
  readonly changed?: string;
  readonly changedFails?: boolean;
  readonly head?: string;
  readonly headFails?: boolean;
  readonly inside?: boolean;
  readonly untracked?: string;
}

const { REFRESH_CAP_MS, ensureFreshIndex, isIndexStale, runIndexJob } = await import(
  '../../../utils/knowledge-base/freshness.js'
);

const root = '/work/repo';
const indexedAt = '2026-12-08T10:00:00Z';
const indexedMs = Date.parse(indexedAt);

const bad = (): CommandResult => ({ code: 128, stderr: 'not a git repository', stdout: '' });

const ok = (stdout: string): CommandResult => ({ code: 0, stderr: '', stdout });

const makeDependencies = (git: GitScript, mtimes: Readonly<Record<string, number | null>> = {}) => {
  let clock = 0;
  const gitCalls: string[] = [];
  const responders: Readonly<Record<string, () => CommandResult>> = {
    diff: () => (git.changedFails === true ? bad() : ok(git.changed ?? '')),
    log: () => (git.headFails === true ? bad() : ok(`${git.head ?? '2026-12-08T09:00:00Z'}\n`)),
    'ls-files': () => ok(git.untracked ?? ''),
    'rev-parse': () => (git.inside === false ? bad() : ok('true\n')),
  };
  const dependencies = {
    executor: async (spec: { readonly args: readonly string[] }): Promise<CommandResult> => {
      gitCalls.push(spec.args.join(' '));
      return responders[spec.args[0] ?? '']?.() ?? ok('');
    },
    now: () => clock,
    sleep: async (milliseconds: number) => {
      clock += milliseconds;
    },
    statMtimeMs: async (path: string) => mtimes[path] ?? null,
  };
  return { dependencies, gitCalls };
};

const reply = (text: string, isError = false): KnowledgeBaseBackendResult => ({
  error: isError ? text : null,
  isError,
  text,
});

const makeTransport = (
  startReply: KnowledgeBaseBackendResult,
  pollStates: readonly string[],
): { readonly calls: KnowledgeBaseBackendCall[]; readonly transport: KnowledgeBaseTransport } => {
  const calls: KnowledgeBaseBackendCall[] = [];
  let polls = 0;
  const transport: KnowledgeBaseTransport = {
    call: async (call) => {
      calls.push(call);
      if (call.args.status === true) {
        const state = pollStates[Math.min(polls, pollStates.length - 1)] ?? 'running';
        polls += 1;
        return reply(`{"state":"${state}"}`);
      }
      return startReply;
    },
    close: async () => undefined,
    kind: 'mcp',
  };
  return { calls, transport };
};

test('reports a fresh index when HEAD and every changed file are older than the index', async () => {
  const { dependencies } = makeDependencies(
    { changed: 'a.ts\n', untracked: 'b.ts\n' },
    { [`${root}/a.ts`]: indexedMs - 1, [`${root}/b.ts`]: indexedMs },
  );
  expect(await isIndexStale(root, indexedAt, dependencies)).toBe('fresh');
});

test('reports stale when the HEAD commit is newer than the index', async () => {
  const { dependencies } = makeDependencies({ head: '2026-12-08T11:00:00Z' });
  expect(await isIndexStale(root, indexedAt, dependencies)).toBe('stale');
});

test.each([
  [{ changed: 'a.ts\n' }, 'changed against HEAD, staged or not'],
  [{ untracked: 'new.ts\n' }, 'untracked'],
])('reports stale when a %#:%s file is newer than the index', async (git) => {
  const { dependencies } = makeDependencies(git, {
    [`${root}/a.ts`]: indexedMs + 1,
    [`${root}/new.ts`]: indexedMs + 1,
  });
  expect(await isIndexStale(root, indexedAt, dependencies)).toBe('stale');
});

test('ignores deleted paths and paths that no longer exist', async () => {
  const { dependencies } = makeDependencies({ changed: 'gone.ts\nvanished.ts\n' });
  expect(await isIndexStale(root, indexedAt, dependencies)).toBe('fresh');
});

test('leaves a non-git root and an unreadable index time unchecked', async () => {
  const outside = makeDependencies({ inside: false });
  expect(await isIndexStale(root, indexedAt, outside.dependencies)).toBe('unchecked');
  expect(outside.gitCalls).toEqual(['rev-parse --is-inside-work-tree']);
  const unreadable = makeDependencies({});
  expect(await isIndexStale(root, null, unreadable.dependencies)).toBe('unchecked');
  expect(await isIndexStale(root, 'not a date', unreadable.dependencies)).toBe('unchecked');
  expect(unreadable.gitCalls).toEqual([]);
});

test('leaves the index unchecked when the diff command fails and tolerates a failed log', async () => {
  const failingStatus = makeDependencies({ changedFails: true });
  expect(await isIndexStale(root, indexedAt, failingStatus.dependencies)).toBe('unchecked');
  const failingLog = makeDependencies({ headFails: true });
  expect(await isIndexStale(root, indexedAt, failingLog.dependencies)).toBe('fresh');
});

test('starts one async full index and polls until it succeeds', async () => {
  const { dependencies } = makeDependencies({});
  const { calls, transport } = makeTransport(reply('{"state":"queued"}'), ['running', 'succeeded']);
  const job = await runIndexJob(transport, root, dependencies);
  expect(job.state).toBe('succeeded');
  expect(calls[0]).toMatchObject({
    args: { async: true, mode: 'full', repo_path: root },
    tool: 'index_repository',
  });
  expect(calls.filter((call) => call.args.status === true)).toHaveLength(2);
  expect(calls.some((call) => call.args.mode === 'fast')).toBe(false);
});

test('fails the job on a failed or cancelled terminal state', async () => {
  const { dependencies } = makeDependencies({});
  const failedRun = await runIndexJob(
    makeTransport(reply('{}'), ['failed']).transport,
    root,
    dependencies,
  );
  expect(failedRun.state).toBe('failed');
  const cancelled = await runIndexJob(
    makeTransport(reply('{}'), ['cancelled']).transport,
    root,
    dependencies,
  );
  expect(cancelled.state).toBe('failed');
});

test('times out after the cap when the job never reaches a terminal state', async () => {
  const { dependencies } = makeDependencies({});
  const { calls, transport } = makeTransport(reply('{"state":"queued"}'), ['running']);
  const job = await runIndexJob(transport, root, dependencies, 2000);
  expect(job.state).toBe('timeout');
  expect(calls.filter((call) => call.args.status === true)).toHaveLength(4);
});

test('reports a refused start and flags a refused root', async () => {
  const { dependencies } = makeDependencies({});
  const refused = await runIndexJob(
    makeTransport(reply(`${root} is outside the allowed root.`, true), []).transport,
    root,
    dependencies,
  );
  expect(refused).toMatchObject({ rootNotAllowed: true, state: 'failed' });
  const broken = await runIndexJob(
    makeTransport(reply('async and status must be booleans', true), []).transport,
    root,
    dependencies,
  );
  expect(broken).toMatchObject({ rootNotAllowed: false, state: 'failed' });
});

test('survives a transport that throws', async () => {
  const { dependencies } = makeDependencies({});
  const throwing: KnowledgeBaseTransport = {
    call: async () => {
      throw new Error('socket closed');
    },
    close: async () => undefined,
    kind: 'mcp',
  };
  const job = await runIndexJob(throwing, root, dependencies);
  expect(job).toMatchObject({ detail: 'socket closed', state: 'failed' });
});

test('makes no index call for a fresh index', async () => {
  const { dependencies } = makeDependencies({});
  const { calls, transport } = makeTransport(reply('{}'), ['succeeded']);
  const result = await ensureFreshIndex({
    dependencies,
    index: 'repo',
    indexedAt,
    root,
    transport,
  });
  expect(result).toMatchObject({ created: false, fallbackReason: null, refreshed: false });
  expect(calls).toEqual([]);
});

test('makes no index call for a non-git root', async () => {
  const { dependencies } = makeDependencies({ inside: false });
  const { calls, transport } = makeTransport(reply('{}'), ['succeeded']);
  const result = await ensureFreshIndex({
    dependencies,
    index: 'repo',
    indexedAt,
    root,
    transport,
  });
  expect(result).toMatchObject({ fallbackReason: null, refreshed: false });
  expect(calls).toEqual([]);
});

test('refreshes a stale index once and reports it refreshed', async () => {
  const { dependencies } = makeDependencies({ head: '2026-12-08T11:00:00Z' });
  const { calls, transport } = makeTransport(reply('{}'), ['succeeded']);
  const result = await ensureFreshIndex({
    dependencies,
    index: 'repo',
    indexedAt,
    root,
    transport,
  });
  expect(result).toMatchObject({ created: false, fallbackReason: null, refreshed: true });
  expect(calls.filter((call) => call.args.async === true)).toHaveLength(1);
});

test('keeps the old index and reports the timeout reason with the index age', async () => {
  const { dependencies } = makeDependencies({ head: '2026-12-08T11:00:00Z' });
  const { transport } = makeTransport(reply('{}'), ['running']);
  const result = await ensureFreshIndex({
    dependencies,
    index: 'repo',
    indexedAt,
    root,
    transport,
  });
  expect(result).toMatchObject({ fallbackReason: 'refresh-timeout', refreshed: false });
  expect(result.caveats[0]).toContain(indexedAt);
  expect(REFRESH_CAP_MS).toBe(20_000);
});

test('keeps the old index and reports a failed refresh', async () => {
  const { dependencies } = makeDependencies({ head: '2026-12-08T11:00:00Z' });
  const { transport } = makeTransport(reply('{}'), ['failed']);
  const result = await ensureFreshIndex({
    dependencies,
    index: 'repo',
    indexedAt,
    root,
    transport,
  });
  expect(result).toMatchObject({ fallbackReason: 'refresh-failed', refreshed: false });
});

test('creates the first index when none exists', async () => {
  const { dependencies, gitCalls } = makeDependencies({});
  const { transport } = makeTransport(reply('{}'), ['succeeded']);
  const result = await ensureFreshIndex({
    dependencies,
    index: null,
    indexedAt: null,
    root,
    transport,
  });
  expect(result).toMatchObject({ created: true, fallbackReason: null, refreshed: true });
  expect(gitCalls).toEqual([]);
});

test('reports first-index timeout and failure with their reasons', async () => {
  const { dependencies } = makeDependencies({});
  const slow = await ensureFreshIndex({
    dependencies,
    index: null,
    indexedAt: null,
    root,
    transport: makeTransport(reply('{}'), ['running']).transport,
  });
  expect(slow).toMatchObject({
    created: false,
    fallbackReason: 'index-created-timeout',
    refreshed: false,
  });
  const failing = await ensureFreshIndex({
    dependencies,
    index: null,
    indexedAt: null,
    root,
    transport: makeTransport(reply('{}'), ['failed']).transport,
  });
  expect(failing.fallbackReason).toBe('index-create-failed');
});

test('reports a refused root with the allow-root command and never calls it', async () => {
  const { dependencies } = makeDependencies({});
  const { calls, transport } = makeTransport(
    reply(`${root} is outside the allowed root.`, true),
    [],
  );
  const result = await ensureFreshIndex({
    dependencies,
    index: null,
    indexedAt: null,
    root,
    transport,
  });
  expect(result.fallbackReason).toBe('root-not-allowed');
  expect(result.caveats[0]).toContain(`codebase-memory-mcp allow-root ${root}`);
  expect(calls.every((call) => call.tool === 'index_repository')).toBe(true);
});
