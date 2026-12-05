import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import * as realFsPromises from 'node:fs/promises';
import * as realOs from 'node:os';
import path from 'node:path';
import realTls from 'node:tls';
import type {
  LocalFile,
  ModelHandle,
  ReaderDependencies,
} from '../../../../scripts/objective-reader/index.js';
import { fakeTokenizer, MODEL_CONFIG } from '../model-config.js';

mock.module('node:fs/promises', () => realFsPromises);
mock.module('node:os', () => realOs);
mock.module('node:path', () => ({ default: path }));
mock.module('node:tls', () => ({ ...realTls, default: realTls }));
mock.module('webgpu', () => ({
  create: mock(() => ({ requestAdapter: mock(async () => ({})) })),
  globals: { GPUBufferUsage: 'usage' },
}));

const { EXIT_CODES, MODEL_REVISION, VENDORED_BUNDLE_SHA256, run } = await import(
  '../../../../scripts/objective-reader/index.js'
);

const original = { error: console.error, log: console.log };

beforeEach(() => {
  console.error = mock();
  console.log = mock();
});

afterEach(() => {
  console.error = original.error;
  console.log = original.log;
});

const BUNDLE = JSON.stringify({
  document: 'Rule one.',
  instructions: 'Answer.',
  prompts: [{ query: 'Q1?\nA) alpha\nB) beta', query_id: 'q1', run: 1 }],
});
const WEIGHTS: LocalFile = { body: () => 'body', size: 10 };
const ARGS = ['/in/b.json', '/out/a.jsonl'];

const modelOf = (): ModelHandle => ({
  dispose: mock(),
  encodePrompt: () => [1, 2, 3],
  generate: () =>
    (async function* () {
      yield { text: 'Answer: A' };
    })(),
  warmup: mock(async () => undefined),
});

const setup = (options: {
  readonly config?: string;
  readonly totalMemory: number;
  readonly weights?: LocalFile;
}) => {
  const logs: string[] = [];
  const load = mock(async () => modelOf());
  const plan = JSON.stringify({ files: [], id: 'm', sha: MODEL_REVISION });
  const deps: ReaderDependencies = {
    assignGlobals: mock(),
    env: { HF_HOME: '/cache' },
    exists: mock(async (target: string) => target.endsWith('objective-reader-plan.json')),
    fetch: mock(async () => new Response('')),
    hashFile: mock(async () => ''),
    hashText: mock(() => VENDORED_BUNDLE_SHA256),
    home: '/home',
    importSource: mock(async () => ({ Gemma4Mobile: { load } })),
    importTokenizers: mock(async () => fakeTokenizer() as never),
    importWebgpu: mock(async () => ({
      create: () => ({ requestAdapter: async () => ({}) }),
      globals: {},
    })),
    installNavigatorGpu: mock(),
    log: (message: string) => {
      logs.push(message);
    },
    mkdir: mock(async () => undefined),
    now: mock(() => 0),
    openLocalFile: mock(async () => options.weights),
    readText: mock(async (target: string) => {
      if (target.endsWith('/config.json')) {
        return options.config ?? MODEL_CONFIG;
      }
      return target.endsWith('objective-reader-plan.json') ? plan : BUNDLE;
    }),
    readVendoredBundle: mock(async () => 'vendored'),
    rename: mock(async () => undefined),
    symlink: mock(async () => undefined),
    totalMemory: () => options.totalMemory,
    writeBody: mock(async () => undefined),
    writeText: mock(async () => undefined),
  };
  return { deps, load, logs };
};

test('refuses before loading weights when one instance would pass the ceiling', async () => {
  const { deps, load } = setup({ totalMemory: 20, weights: WEIGHTS });
  await expect(run(ARGS, deps)).rejects.toMatchObject({
    exitCode: EXIT_CODES.tooLong,
    message: expect.stringContaining('exceed its memory ceiling'),
  });
  expect(load).not.toHaveBeenCalled();
});

test('logs the estimate and flags a run above the target but under the ceiling', async () => {
  // 10 weight bytes + 8192 rows * 6144 bytes = 50331658; the ceiling is 35% and the target 25%.
  const { deps, logs } = setup({ totalMemory: 160_000_000, weights: WEIGHTS });
  expect(await run(ARGS, deps)).toBe(EXIT_CODES.answered);
  expect(
    logs.some((line) => /^memory estimated .* at capacity 8192; above the target$/u.test(line)),
  ).toBe(true);
});

test('logs the estimate with no warning below the target', async () => {
  const { deps, logs } = setup({ totalMemory: 38_654_705_664, weights: WEIGHTS });
  expect(await run(ARGS, deps)).toBe(EXIT_CODES.answered);
  expect(logs.some((line) => /^memory estimated .* at capacity 8192$/u.test(line))).toBe(true);
});

test.each([
  ['missing weights', undefined, MODEL_CONFIG],
  ['an unreadable config', WEIGHTS, 'not json'],
  ['an incomplete config', WEIGHTS, '{}'],
])('stops when %s hide the instance size', async (_name, weights, config) => {
  const { deps, load } = setup({ config, totalMemory: 38_654_705_664, weights });
  await expect(run(ARGS, deps)).rejects.toMatchObject({ exitCode: EXIT_CODES.failure });
  expect(load).not.toHaveBeenCalled();
});
