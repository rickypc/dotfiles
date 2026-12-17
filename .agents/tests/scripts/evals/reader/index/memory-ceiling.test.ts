import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import * as realFsPromises from 'node:fs/promises';
import * as realOs from 'node:os';
import path from 'node:path';
import realTls from 'node:tls';
import type {
  LocalFile,
  ModelHandle,
  ReaderDependencies,
} from '../../../../../scripts/evals/reader/index.js';
import { MODEL_CONFIG } from '../../../../helper/model-config.js';

mock.module('node:fs/promises', () => realFsPromises);
mock.module('node:os', () => realOs);
mock.module('node:path', () => ({ default: path }));
mock.module('node:tls', () => ({ ...realTls, default: realTls }));
mock.module('webgpu', () => ({
  create: mock(() => ({ requestAdapter: mock(async () => ({})) })),
  globals: { GPUBufferUsage: 'usage' },
}));

const { answerAll, EXIT_CODES, loadForPool, MODEL_REVISION } = await import(
  '../../../../../scripts/evals/reader/index.js'
);
const { VENDORED_BUNDLE_SHA256 } = await import(
  '../../../../../scripts/evals/reader/vendor-bundle.js'
);

const { checkMemory } = await import('../../../../../scripts/evals/reader/memory.js');
const original = { error: console.error, log: console.log };

beforeEach(() => {
  console.error = mock();
  console.log = mock();
});

afterEach(() => {
  console.error = original.error;
  console.log = original.log;
});

const BUNDLE = {
  document: 'Rule one.',
  instructions: 'Answer.',
  prompts: [{ query: 'Q1?\nA) alpha\nB) beta', query_id: 'q1', run: 1 }],
};
const WEIGHTS: LocalFile = { body: () => 'body', size: 10 };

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
  readonly hash?: string;
  readonly config?: string;
  readonly freeMemory: number;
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
    freeMemory: () => options.freeMemory,
    hashFile: mock(async () => ''),
    hashText: mock(() => options.hash ?? VENDORED_BUNDLE_SHA256),
    home: '/home',
    importSource: mock(async () => ({ Gemma4Mobile: { load } })),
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
      return target.endsWith('objective-reader-plan.json') ? plan : '';
    }),
    readVendoredBundle: mock(async () => 'vendored'),
    rename: mock(async () => undefined),
    symlink: mock(async () => undefined),
    writeBody: mock(async () => undefined),
    writeText: mock(async () => undefined),
  };
  return { deps, load, logs };
};

test('a lone instance loads and logs the figures even above the ceiling', async () => {
  const { deps, load, logs } = setup({ freeMemory: 20, weights: WEIGHTS });
  expect(await loadForPool(deps, BUNDLE, 8192)).toBeDefined();
  expect(load).toHaveBeenCalled();
  expect(logs.some((line) => line.endsWith('; above the target'))).toBe(true);
});
test('checkMemory refuses before loading weights when asked to enforce the ceiling', async () => {
  const { deps } = setup({ freeMemory: 20, weights: WEIGHTS });
  expect(checkMemory(deps, '/snapshot', 8192)).rejects.toMatchObject({
    exitCode: EXIT_CODES.tooLong,
    message: expect.stringContaining('exceed its memory ceiling'),
  });
});
test('logs the estimate and flags a run above the target but under the ceiling', async () => {
  // 10 weight bytes + 8192 rows * 6144 bytes = 50331658; the ceiling is 35% and the target 25%.
  const { deps, logs } = setup({ freeMemory: 160_000_000, weights: WEIGHTS });
  expect(await loadForPool(deps, BUNDLE, 8192)).toBeDefined();
  expect(
    logs.some((line) => /^memory estimated .* at capacity 8192; above the target$/u.test(line)),
  ).toBe(true);
});

test('logs the estimate with no warning below the target', async () => {
  const { deps, logs } = setup({ freeMemory: 38_654_705_664, weights: WEIGHTS });
  expect(await loadForPool(deps, BUNDLE, 8192)).toBeDefined();
  expect(logs.some((line) => /^memory estimated .* at capacity 8192$/u.test(line))).toBe(true);
});

test.each([
  ['missing weights', undefined, MODEL_CONFIG],
  ['an unreadable config', WEIGHTS, 'not json'],
  ['an incomplete config', WEIGHTS, '{}'],
])('stops when %s hide the instance size', async (_name, weights, config) => {
  const { deps, load } = setup({ config, freeMemory: 38_654_705_664, weights });
  expect(loadForPool(deps, BUNDLE, 8192)).rejects.toMatchObject({ exitCode: EXIT_CODES.failure });
  expect(load).not.toHaveBeenCalled();
});
test('refuses a vendored runtime bundle that does not match its pinned hash', async () => {
  const { deps, load } = setup({ freeMemory: 38_654_705_664, hash: 'stale', weights: WEIGHTS });
  expect(loadForPool(deps, BUNDLE, 8192)).rejects.toMatchObject({
    exitCode: EXIT_CODES.integrity,
  });
  expect(load).not.toHaveBeenCalled();
});
test('answers a router bundle with the selection prompt and logs an unparseable reply', async () => {
  const { deps, logs } = setup({ freeMemory: 38_654_705_664, weights: WEIGHTS });
  const model: ModelHandle = {
    ...modelOf(),
    generate: () =>
      (async function* () {
        yield { text: 'banana' };
      })(),
  };
  const router = {
    document: 'Skill catalog:\n- aidp: Plans work.',
    instructions: 'Route it.',
    names: ['aidp'],
    prompts: [{ query: 'Plan a change.', query_id: 'q1', run: 1 }],
  };
  const answered = await answerAll(model, router, deps);
  expect(answered.lines).toHaveLength(1);
  expect(logs.some((line) => line.startsWith('unparseable reply for'))).toBe(true);
});
test('answers a document bundle with the document reader prompt', async () => {
  const { deps } = setup({ freeMemory: 38_654_705_664, weights: WEIGHTS });
  const answered = await answerAll(modelOf(), BUNDLE, deps);
  expect(answered.lines).toHaveLength(1);
  expect(answered.lines[0]).toContain('"answer":"A"');
});
