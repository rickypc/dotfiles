import { expect, mock, test } from 'bun:test';
import * as realPath from 'node:path';
import type { BatchHooks } from '../../../scripts/objective-reader/batch.js';
import type {
  ModelHandle,
  ReaderBundle,
  ReaderDependencies,
  ReaderFailure,
} from '../../../scripts/objective-reader/index.js';
import * as realReader from '../../../scripts/objective-reader/index.js';

// Real implementations are registered so no divergent double leaks into other same-process files.
mock.module('node:path', () => realPath);
mock.module('./objective-reader.js', () => realReader);

const { parseBatchManifest, runBatch } = await import('../../../scripts/objective-reader/batch.js');
type Hooks = Parameters<typeof runBatch>[2];

const bundleOf = (document: string): ReaderBundle => ({
  document,
  instructions: 'Answer.',
  prompts: [
    { query: 'Q1?', query_id: 'q1', run: 1 },
    { query: 'Q2?', query_id: 'q2', run: 1 },
  ],
});

const failWith = (message: string): Error => new Error(`fail: ${message}`);

const manifest = (items: unknown[]): string => JSON.stringify({ items });

const modelOf = (): ModelHandle => ({
  dispose: mock(),
  encodePrompt: () => [],
  generate: () => (async function* () {})(),
  warmup: mock(async () => undefined),
});

const setup = (files: Record<string, string>, models: ModelHandle[]) => {
  const writes = new Map<string, string>();
  const logs: string[] = [];
  const deps: ReaderDependencies = {
    assignGlobals: mock(),
    env: {},
    exists: mock(async () => false),
    fetch: mock(async () => new Response('')),
    hashFile: mock(async () => ''),
    hashText: mock(() => ''),
    home: '/home',
    importSource: mock(async () => ({ Gemma4Mobile: { load: mock() } })),
    importTokenizers: mock(async () => ({ Tokenizer: class {} }) as never),
    importWebgpu: mock(async () => ({ create: mock(), globals: {} })),
    installNavigatorGpu: mock(),
    log: (message: string) => {
      logs.push(message);
    },
    mkdir: mock(async () => undefined),
    now: mock(() => 0),
    openLocalFile: mock(async () => undefined),
    readText: mock(async (target: string) => files[target] ?? ''),
    readVendoredBundle: mock(async () => ''),
    rename: mock(async () => undefined),
    symlink: mock(async () => undefined),
    totalMemory: () => 38654705664,
    writeBody: mock(async () => undefined),
    writeText: mock(async (target: string, content: string) => {
      writes.set(target, content);
    }),
  };
  const withSession = mock(
    async (_bundle: ReaderBundle, run: (model: ModelHandle) => Promise<unknown>) => {
      const model = models.shift() as ModelHandle;
      try {
        return await run(model);
      } finally {
        await model.dispose?.();
      }
    },
  );
  const suggest = mock(
    async (_model: ModelHandle, _bundle: ReaderBundle, failure: ReaderFailure) =>
      `fix ${failure.id}`,
  );
  const release = mock(async () => undefined);
  const retain = mock(async (_bundle: ReaderBundle, _capacity: number) => release);
  const hooks: Hooks = {
    answerAll: async (_model, bundle) => ({
      lines: bundle.prompts.map(({ query_id: id }) =>
        id === 'q1'
          ? JSON.stringify({ answer: 'B', query_id: id })
          : JSON.stringify({ query_id: id, skill_name: 'alpha' }),
      ),
      rawLines: bundle.prompts.map(({ query_id: id }) =>
        JSON.stringify({ query_id: id, raw_reply: `raw ${id}` }),
      ),
    }),
    capacityFor: (bundle) => bundle.document.length * 1024,
    fail: failWith,
    memoryFor: async () => ({
      ceiling: 100,
      estimate: 10,
      target: 50,
      withinCeiling: true,
      withinTarget: true,
    }),
    parseBundle: (content) => bundleOf(content),
    preflight: async () => [],
    retain,
    suggest,
    usage: () => 'USAGE',
    withSession: withSession as unknown as BatchHooks['withSession'],
  };
  return { deps, hooks, logs, release, retain, suggest, withSession, writes };
};

test('answers bundles of equal capacity in one batch with optional outputs', async () => {
  const model = modelOf();
  const second = modelOf();
  const { deps, hooks, logs, release, retain, withSession, suggest, writes } = setup(
    {
      '/in/a.json': 'doc a',
      '/in/b.json': 'doc b',
      '/in/batch.json': manifest([
        {
          answersPath: '/o/a1',
          bundlePath: '/in/a.json',
          expected: { missing: 'A', q1: 'A', q2: 'beta' },
          rawRepliesPath: '/o/r1',
          suggestionsPath: '/o/s1',
        },
        { answersPath: '/o/a2', bundlePath: '/in/b.json' },
      ]),
    },
    [model, second],
  );
  await runBatch(['/in/batch.json'], deps, hooks);
  expect(withSession).toHaveBeenCalledTimes(2);
  expect(retain).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledTimes(1);
  expect(model.warmup).toHaveBeenCalledTimes(1);
  expect(model.dispose).toHaveBeenCalledTimes(1);
  expect(second.dispose).toHaveBeenCalledTimes(1);
  expect(writes.get('/o/a1')).toBe(
    '{"answer":"B","query_id":"q1"}\n{"query_id":"q2","skill_name":"alpha"}\n',
  );
  expect(writes.get('/o/a2')).toBe(writes.get('/o/a1'));
  expect(writes.get('/o/r1')).toBe(
    '{"query_id":"q1","raw_reply":"raw q1"}\n{"query_id":"q2","raw_reply":"raw q2"}\n',
  );
  expect(suggest.mock.calls.map((call) => call[2])).toEqual([
    { expected: 'A', given: 'B', id: 'q1', query: 'Q1?', rawReply: 'raw q1' },
    { expected: 'beta', given: 'alpha', id: 'q2', query: 'Q2?', rawReply: 'raw q2' },
  ]);
  expect(writes.get('/o/s1')).toBe(
    '{"id":"q1","suggestion":"fix q1"}\n{"id":"q2","suggestion":"fix q2"}\n',
  );
  expect(writes.has('/o/r2')).toBe(false);
  expect(logs).toEqual([
    'GPU ready; answered 2 probes for /in/a.json',
    'GPU ready; answered 2 probes for /in/b.json',
  ]);
});

test('sizes one instance to the largest document and shares it across the batch', async () => {
  const { deps, hooks, release, retain, withSession } = setup(
    {
      '/in/a.json': 'x',
      '/in/b.json': 'xxxx',
      '/in/batch.json': manifest([
        { answersPath: '/o/a', bundlePath: '/in/a.json' },
        { answersPath: '/o/b', bundlePath: '/in/b.json' },
        { answersPath: '/o/c', bundlePath: '/in/c.json' },
      ]),
      '/in/c.json': 'xx',
    },
    [modelOf(), modelOf(), modelOf()],
  );
  await runBatch(['/in/batch.json'], deps, hooks);
  expect(retain).toHaveBeenCalledTimes(1);
  expect(retain.mock.calls[0]?.[0].document).toBe('xxxx');
  expect(retain.mock.calls[0]?.[1]).toBe(4096);
  const capacities = (withSession.mock.calls as unknown as [unknown, unknown, number][]).map(
    (call) => call[2],
  );
  expect(capacities).toEqual([4096, 4096, 4096]);
  expect(release).toHaveBeenCalledTimes(1);
});

test('writes empty suggestions when nothing failed and uses an empty expected map by default', async () => {
  const { deps, hooks, suggest, writes } = setup(
    {
      '/in/a.json': 'doc a',
      '/in/batch.json': manifest([
        { answersPath: '/o/a', bundlePath: '/in/a.json', suggestionsPath: '/o/s' },
        {
          answersPath: '/o/b',
          bundlePath: '/in/a.json',
          expected: { q1: 'B' },
          suggestionsPath: '/o/t',
        },
      ]),
    },
    [modelOf(), modelOf()],
  );
  await runBatch(['/in/batch.json'], deps, hooks);
  expect(suggest).not.toHaveBeenCalled();
  expect(writes.get('/o/s')).toBe('');
  expect(writes.get('/o/t')).toBe('');
});

test('releases the model of a failing document and stops the batch', async () => {
  const first = modelOf();
  const failing = modelOf();
  const { deps, hooks, release, writes } = setup(
    {
      '/in/a.json': 'doc a',
      '/in/b.json': 'doc b',
      '/in/batch.json': manifest([
        { answersPath: '/o/a', bundlePath: '/in/a.json' },
        { answersPath: '/o/b', bundlePath: '/in/b.json' },
        { answersPath: '/o/c', bundlePath: '/in/c.json' },
      ]),
      '/in/c.json': 'doc c',
    },
    [first, failing],
  );
  let calls = 0;
  const failOnSecond: typeof hooks.answerAll = async (model, bundle, readerDeps) => {
    calls += 1;
    if (calls === 2) {
      throw new Error('reader failed');
    }
    return hooks.answerAll(model, bundle, readerDeps);
  };
  await expect(
    runBatch(['/in/batch.json'], deps, { ...hooks, answerAll: failOnSecond }),
  ).rejects.toThrow('reader failed');
  expect(writes.has('/o/a')).toBe(true);
  expect(writes.has('/o/b')).toBe(false);
  expect(writes.has('/o/c')).toBe(false);
  expect(first.dispose).toHaveBeenCalledTimes(1);
  expect(failing.dispose).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledTimes(1);
});

test.each([
  ['invalid JSON', 'not json'],
  ['no items array', '{}'],
  ['no items', manifest([])],
  ['a null item', manifest([null])],
  ['a relative path', manifest([{ answersPath: 'a', bundlePath: '/in/a.json' }])],
  [
    'a relative optional path',
    manifest([{ answersPath: '/o/a', bundlePath: '/i', rawRepliesPath: 'r' }]),
  ],
  [
    'a non-string optional path',
    manifest([{ answersPath: '/o/a', bundlePath: '/i', suggestionsPath: 3 }]),
  ],
  [
    'a non-object expected map',
    manifest([{ answersPath: '/o/a', bundlePath: '/i', expected: 'A' }]),
  ],
  ['a null expected map', manifest([{ answersPath: '/o/a', bundlePath: '/i', expected: null }])],
])('parseBatchManifest rejects %s', (_name, content) => {
  expect(() => parseBatchManifest(content, '/in/batch.json', failWith)).toThrow(
    'fail: /in/batch.json',
  );
});

test('parseBatchManifest accepts a complete manifest', () => {
  const item = {
    answersPath: '/o/a',
    bundlePath: '/in/a.json',
    expected: { q1: 'A' },
    rawRepliesPath: '/o/r',
    suggestionsPath: '/o/s',
  };
  expect(parseBatchManifest(manifest([item]), '/in/batch.json', failWith)).toEqual([item]);
});

test.each([[[]], [['relative.json']], [['/a.json', '/b.json']]])(
  'runBatch rejects arguments %j with the usage text',
  async (args) => {
    const { deps, hooks } = setup({}, [modelOf()]);
    await expect(runBatch(args, deps, hooks)).rejects.toThrow('fail: USAGE');
  },
);

const items = (documents: Record<string, string>, extra: Record<string, object> = {}) => ({
  '/in/batch.json': manifest(
    Object.keys(documents).map((name) => ({
      answersPath: `/o/${name}`,
      bundlePath: `/in/${name}.json`,
      ...extra[name],
    })),
  ),
  ...Object.fromEntries(
    Object.entries(documents).map(([name, text]) => [`/in/${name}.json`, text]),
  ),
});

const planOf = (capacity: number, limits: { ceiling: number; target: number }) => ({
  ceiling: limits.ceiling,
  estimate: capacity,
  target: limits.target,
  withinCeiling: capacity <= limits.ceiling,
  withinTarget: capacity <= limits.target,
});

test('rejects a failing candidate before any model work and skips the rest of its group', async () => {
  const preflight = mock(async (spec: { document: string }) =>
    spec.document === 'bad.md' ? [{ check: 'line-limit', reason: 'too long' }] : [],
  );
  const { deps, hooks, logs, retain, withSession, writes } = setup(
    items(
      { a: 'x', b: 'x', c: 'x', d: 'x' },
      {
        a: { group: 'one', preflight: { document: 'bad.md' } },
        b: { group: 'one' },
        c: { group: 'two', preflight: { document: 'good.md' } },
      },
    ),
    [modelOf(), modelOf()],
  );
  const outcomes = await runBatch(['/in/batch.json'], deps, { ...hooks, preflight });
  expect(outcomes).toEqual([
    {
      bundlePath: '/in/a.json',
      rejections: [{ check: 'line-limit', reason: 'too long' }],
      status: 'rejected',
    },
    { bundlePath: '/in/b.json', reason: 'one was rejected by preflight', status: 'skipped' },
    { bundlePath: '/in/c.json', probes: 2, status: 'answered' },
    { bundlePath: '/in/d.json', probes: 2, status: 'answered' },
  ]);
  expect(preflight).toHaveBeenCalledTimes(2);
  expect(logs).toContain('REJECTED by line-limit: too long [/in/a.json]');
  expect(withSession).toHaveBeenCalledTimes(2);
  expect(retain).toHaveBeenCalledTimes(1);
  expect([...writes.keys()].sort()).toEqual(['/o/c', '/o/d']);
});

test('rejects a document whose instance would pass the memory ceiling and keeps the others', async () => {
  const { deps, hooks, logs } = setup(items({ huge: 'xxxxxxxx', small: 'x' }), [modelOf()]);
  const outcomes = await runBatch(['/in/batch.json'], deps, {
    ...hooks,
    memoryFor: async (capacity) => planOf(capacity, { ceiling: 4096, target: 4096 }),
  });
  expect(outcomes.map(({ status }) => status)).toEqual(['rejected', 'answered']);
  expect(outcomes[0]).toMatchObject({
    rejections: [{ check: 'memory', reason: expect.stringContaining('over the') }],
  });
  expect(logs.some((line) => line.startsWith('REJECTED by memory:'))).toBe(true);
});

test('groups items by capacity, one instance per group, and returns outcomes in input order', async () => {
  const documents = { a: 'xxxx', b: 'x', c: 'xxxx', d: 'xx', e: 'x' };
  const { deps, hooks, release, retain, withSession } = setup(items(documents), [
    modelOf(),
    modelOf(),
    modelOf(),
    modelOf(),
    modelOf(),
  ]);
  const outcomes = await runBatch(['/in/batch.json'], deps, {
    ...hooks,
    memoryFor: async (capacity) => planOf(capacity, { ceiling: 99999, target: 2048 }),
  });
  expect(outcomes.map(({ bundlePath }) => bundlePath)).toEqual(
    ['a', 'b', 'c', 'd', 'e'].map((name) => `/in/${name}.json`),
  );
  expect(outcomes.every(({ status }) => status === 'answered')).toBe(true);
  // Capacities 4096, 1024, 4096, 2048, 1024 with a 2048 target: [1024, 1024, 2048], [4096], [4096].
  expect(retain.mock.calls.map((call) => call[1])).toEqual([2048, 4096, 4096]);
  expect(release).toHaveBeenCalledTimes(3);
  const capacities = (withSession.mock.calls as unknown as [unknown, unknown, number][]).map(
    (call) => call[2],
  );
  expect(capacities).toEqual([2048, 2048, 2048, 4096, 4096]);
});

test('parseBatchManifest accepts a group and a preflight spec and rejects malformed ones', () => {
  const item = {
    answersPath: '/o/a',
    bundlePath: '/in/a.json',
    group: 'g',
    preflight: { document: 'skills/x/SKILL.md', setPath: '/s.json' },
  };
  expect(parseBatchManifest(manifest([item]), '/in/batch.json', failWith)).toEqual([item]);
  for (const bad of [{ group: 3 }, { preflight: { document: 3 } }, { preflight: 'x' }]) {
    expect(() =>
      parseBatchManifest(
        manifest([{ answersPath: '/o/a', bundlePath: '/in/a.json', ...bad }]),
        '/in/batch.json',
        failWith,
      ),
    ).toThrow('fail: /in/batch.json');
  }
});
