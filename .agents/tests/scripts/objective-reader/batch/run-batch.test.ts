import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import * as realFsPromises from 'node:fs/promises';
import * as realOs from 'node:os';
import path from 'node:path';
import realTls from 'node:tls';
import type {
  ChatMessage,
  ModelHandle,
  ReaderDependencies,
} from '../../../../scripts/objective-reader/index.js';
import type { CliContext } from '../../../../utils/cli/context.js';
import { runCommand } from '../../../../utils/cli/index.js';
import { fakeTokenizer, MODEL_CONFIG } from '../model-config.js';

mock.module('node:fs/promises', () => realFsPromises);
mock.module('node:os', () => realOs);
mock.module('node:path', () => ({ default: path }));
mock.module('node:tls', () => ({ ...realTls, default: realTls }));
mock.module('webgpu', () => ({
  create: mock(() => ({ requestAdapter: mock(async () => ({})) })),
  globals: { GPUBufferUsage: 'usage' },
}));
mock.module(
  './objective-reader-batch.js',
  () => import('../../../../scripts/objective-reader/batch.js'),
);

const {
  createCommand,
  EXIT_CODES,
  MODEL_REVISION,
  SUGGEST_MAX_NEW_TOKENS,
  VENDORED_BUNDLE_SHA256,
  run,
} = await import('../../../../scripts/objective-reader/index.js');

const original = { error: console.error, exit: process.exit, log: console.log };
const consoleError = mock();
const consoleLog = mock();
const processExit = mock();

beforeEach(() => {
  console.error = consoleError;
  console.log = consoleLog;
  process.exit = processExit as unknown as typeof process.exit;
});

afterEach(() => {
  console.error = original.error;
  console.log = original.log;
  process.exit = original.exit;
  consoleError.mockClear();
  consoleLog.mockClear();
  processExit.mockClear();
});

const bundle = (document: string): string =>
  JSON.stringify({
    document,
    instructions: 'Output one exact answer line.',
    prompts: [{ query: 'Q1?\nA) alpha\nB) beta', query_id: 'q1', run: 1 }],
  });

const modelOf = (encoded = 3): ModelHandle => ({
  dispose: mock(),
  encodePrompt: () => new Array(encoded).fill(1),
  generate: (_messages: readonly ChatMessage[], options: { maxNewTokens: number }) =>
    (async function* () {
      yield {
        text:
          options.maxNewTokens === SUGGEST_MAX_NEW_TOKENS
            ? [
                'Issue: reader',
                'Rule: Rule one.',
                'Derived answer: A',
                'Option text: alpha',
                'Reader answer: B',
                'Repair: none',
                'Check: true',
                'Rewrite: none',
              ].join('\n')
            : 'Answer: B',
      };
    })(),
  warmup: mock(async () => undefined),
});

const setup = (model: ModelHandle, files: Record<string, string>) => {
  const writes = new Map<string, string>();
  const plan = JSON.stringify({ files: [], id: 'm', sha: MODEL_REVISION });
  const deps: ReaderDependencies = {
    assignGlobals: mock(),
    env: { HF_HOME: '/cache' },
    exists: mock(async (target: string) => target.endsWith('objective-reader-plan.json')),
    fetch: mock(async () => new Response('')),
    hashFile: mock(async () => ''),
    hashText: mock(() => VENDORED_BUNDLE_SHA256),
    home: '/home',
    importSource: mock(async () => ({ Gemma4Mobile: { load: mock(async () => model) } })),
    importTokenizers: mock(async () => fakeTokenizer() as never),
    importWebgpu: mock(async () => ({
      create: () => ({ requestAdapter: async () => ({}) }),
      globals: {},
    })),
    installNavigatorGpu: mock(),
    log: mock(),
    mkdir: mock(async () => undefined),
    now: mock(() => 0),
    openLocalFile: mock(async () => ({ body: () => 'body', size: 10 })),
    readText: mock(async (target: string) => {
      if (target.endsWith('/config.json')) {
        return MODEL_CONFIG;
      }
      return target.endsWith('objective-reader-plan.json') ? plan : (files[target] ?? '');
    }),
    readVendoredBundle: mock(async () => 'vendored'),
    rename: mock(async () => undefined),
    symlink: mock(async () => undefined),
    totalMemory: () => 38654705664,
    writeBody: mock(async () => undefined),
    writeText: mock(async (target: string, content: string) => {
      writes.set(target, content);
    }),
  };
  return { deps, writes };
};

const batch = JSON.stringify({
  items: [
    {
      answersPath: '/o/a',
      bundlePath: '/in/a.json',
      expected: { q1: 'A' },
      suggestionsPath: '/o/s',
    },
  ],
});

test('run dispatches batch through the reader hooks and writes answers and suggestions', async () => {
  const model = modelOf();
  const { deps, writes } = setup(model, {
    '/in/a.json': bundle('Rule one.'),
    '/in/batch.json': batch,
  });
  expect(await run(['batch', '/in/batch.json'], deps)).toBe(EXIT_CODES.answered);
  expect(writes.get('/o/a')).toBe('{"answer":"B","query_id":"q1","run":1}\n');
  expect(writes.get('/o/s')).toBe(
    `${JSON.stringify({
      id: 'q1',
      suggestion: [
        'Issue: reader',
        'Rule: Rule one.',
        'Derived answer: A',
        'Option text: alpha',
        'Reader answer: B',
        'Repair: none',
        'Check: true',
        'Rewrite: none',
      ].join('\n'),
    })}\n`,
  );
  expect(model.dispose).toHaveBeenCalledTimes(1);
  expect(consoleError).not.toHaveBeenCalled();
  expect(consoleLog).not.toHaveBeenCalled();
  expect(processExit).not.toHaveBeenCalled();
});

test('run batch reports a document over the context capacity and invalid input', async () => {
  const { deps } = setup(modelOf(9000), {
    '/in/a.json': bundle('Rule one.'),
    '/in/batch.json': batch,
  });
  await expect(run(['batch', '/in/batch.json'], deps)).rejects.toMatchObject({
    exitCode: EXIT_CODES.tooLong,
  });
  await expect(run(['batch'], deps)).rejects.toMatchObject({
    exitCode: EXIT_CODES.failure,
    message: expect.stringContaining('objective-reader/index.ts batch <absolute-batch-json-path>'),
  });
});

const preflightBatch = JSON.stringify({
  items: [
    {
      answersPath: '/o/ok',
      bundlePath: '/in/ok.json',
      preflight: { document: 'skills/x/references/y.md' },
    },
    {
      answersPath: '/o/long',
      bundlePath: '/in/long.json',
      preflight: { document: 'skills/x/SKILL.md' },
    },
  ],
});

test('run batch preflights each candidate with the real checks, sizes memory, and reports outcomes', async () => {
  const { deps, writes } = setup(modelOf(), {
    '/in/batch.json': preflightBatch,
    '/in/long.json': bundle(`${'x'.repeat(100)}\n`.repeat(501)),
    '/in/ok.json': bundle('Rule one.\n'),
  });
  const files = deps.readText;
  const withTokenizer: ReaderDependencies = {
    ...deps,
    importTokenizers: mock(async () => fakeTokenizer() as never),
    readText: mock(async (target: string) =>
      target.endsWith('tokenizer.json') || target.endsWith('tokenizer_config.json')
        ? '{}'
        : files(target),
    ),
  };
  let reported: unknown;
  await run(['batch', '/in/batch.json'], withTokenizer, (outcomes) => {
    reported = outcomes;
  });
  expect(reported).toEqual([
    { bundlePath: '/in/ok.json', probes: 1, status: 'answered' },
    {
      bundlePath: '/in/long.json',
      rejections: [
        {
          check: 'line-limit',
          reason: 'skills/x/SKILL.md has 501 lines; the limit is 500.',
        },
      ],
      status: 'rejected',
    },
  ]);
  expect(writes.has('/o/ok')).toBe(true);
  expect(writes.has('/o/long')).toBe(false);
});

test('the batch command prints the outcomes in manifest order and the other modes print none', async () => {
  const { deps } = setup(modelOf(), {
    '/in/a.json': bundle('Rule one.'),
    '/in/batch.json': batch,
  });
  const out: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: (message) => out.push(message),
  };
  const command = createCommand(() => deps);
  expect(await runCommand(command, ['batch', '/in/batch.json', '--format', 'text'], context)).toBe(
    0,
  );
  expect(JSON.parse(out[0] as string)).toEqual({
    mode: 'batch',
    outcomes: [{ bundlePath: '/in/a.json', probes: 1, status: 'answered' }],
  });
  out.length = 0;
  expect(await runCommand(command, ['/in/a.json', '/o/plain', '--format', 'text'], context)).toBe(
    0,
  );
  expect(JSON.parse(out[0] as string)).toEqual({ mode: 'answer' });
});

describe('the answer verb preflight flags', () => {
  const withTokenizer = (deps: ReaderDependencies): ReaderDependencies => {
    const files = deps.readText;
    return {
      ...deps,
      importTokenizers: mock(async () => fakeTokenizer() as never),
      readText: mock(async (target: string) =>
        target.endsWith('tokenizer.json') || target.endsWith('tokenizer_config.json')
          ? '{}'
          : files(target),
      ),
    };
  };
  const flags = [
    '--raw-replies',
    '/o/raw',
    '--preflight-document',
    'skills/x/SKILL.md',
    '--preflight-set',
    '/s.json',
    '--preflight-ratchet',
    '/r.json',
  ];

  test('rejects with the failing checks on stderr and exit 6 before any answer', async () => {
    const { deps, writes } = setup(modelOf(), {
      '/in/a.json': bundle(`${'x'.repeat(100)}\n`.repeat(501)),
      '/r.json': '{"documents":{}}',
      '/s.json': '{"queries":[]}',
    });
    const logs: string[] = [];
    const logged = { ...withTokenizer(deps), log: (message: string) => logs.push(message) };
    await expect(run([...flags, '/in/a.json', '/o/a'], logged)).rejects.toMatchObject({
      exitCode: EXIT_CODES.rejected,
      message: 'REJECTED by line-limit: skills/x/SKILL.md has 501 lines; the limit is 500.',
    });
    expect(logs).toEqual([
      'REJECTED by line-limit: skills/x/SKILL.md has 501 lines; the limit is 500.',
    ]);
    expect(writes.size).toBe(0);
  });

  test('answers a clean candidate and passes a spec built from only the document', async () => {
    const { deps, writes } = setup(modelOf(), { '/in/a.json': bundle('Rule one.\n') });
    const args = ['--preflight-document', 'skills/x/references/y.md', '/in/a.json', '/o/a'];
    expect(await run(args, withTokenizer(deps))).toBe(EXIT_CODES.answered);
    expect(writes.has('/o/a')).toBe(true);
  });

  test('treats an unreadable set, ratchet, or tokenizer file as missing and rejects', async () => {
    const { deps } = setup(modelOf(), { '/in/a.json': bundle('Rule one.\n') });
    const read = deps.readText;
    const unreadable = {
      ...deps,
      readText: mock(async (target: string) => {
        if (target !== '/in/a.json') {
          throw new Error('unreadable');
        }
        return read(target);
      }),
    };
    const args = [...flags, '/in/a.json', '/o/a'];
    await expect(run(args, unreadable)).rejects.toMatchObject({
      exitCode: EXIT_CODES.rejected,
      message: expect.stringContaining('/s.json is missing'),
    });
  });

  test.each([
    ['a set without a document', ['--preflight-set', '/s.json', '/in/a.json', '/o/a']],
    [
      'a relative set',
      ['--preflight-document', 'd.md', '--preflight-set', 's', '/in/a.json', '/o/a'],
    ],
    ['a repeated flag', ['--raw-replies', '/a', '--raw-replies', '/b', '/in/a.json', '/o/a']],
    ['a relative bundle', ['/in/a.json', 'out']],
  ])('refuses %s with the usage text', async (_name, args) => {
    const { deps } = setup(modelOf(), { '/in/a.json': bundle('Rule one.') });
    await expect(run(args, deps)).rejects.toMatchObject({ exitCode: EXIT_CODES.failure });
  });
});
