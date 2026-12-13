import { describe, expect, mock, test } from 'bun:test';
import {
  EXIT_CODES,
  type ModelHandle,
  NO_ANSWER,
  type ReaderDependencies,
  VENDORED_BUNDLE_SHA256,
} from '../../../../scripts/loom/runtime/index.js';
import { fakeTokenizer, withConfig } from './model-config.js';

// The host client is a transport seam: the SUT and the fake local relative module stay real while
// every external boundary (socket connect, files, GPU, network) is mocked.
const MODEL_SHA =
  // biome-ignore lint/security/noSecrets: a public git revision, not a secret
  'dd693ff40353f057ca5f07e945ad867f4afbf2ec';
const CONFIG_OID = 'b'.repeat(40);
const LFS_OID = 'a'.repeat(64);

const readerReply = (letter: string): string => `Answer: ${letter}`;

// The embedded path's reference frame: answers, raw replies, provenance, and every timing segment.
const hostFrame = {
  context: { capacity: 8192, needed: 19 },
  generationMs: 900,
  lines: [
    '{"answer":"B","query_id":"q1","run":1}',
    '{"answer":"B","query_id":"q1","run":2}',
    `{"answer":"${NO_ANSWER}","query_id":"q2","run":1}`,
  ],
  loadMs: 2000,
  provenance: {
    blobs: [`config.json:${CONFIG_OID}`, `model.safetensors:${LFS_OID}`],
    bundleSha256: VENDORED_BUNDLE_SHA256,
    modelRevision: MODEL_SHA,
  },
  rawLines: [
    JSON.stringify({ query_id: 'q1', raw_reply: readerReply('B'), run: 1 }),
    JSON.stringify({ query_id: 'q1', raw_reply: readerReply('B'), run: 2 }),
    JSON.stringify({ query_id: 'q2', raw_reply: readerReply('B'), run: 1 }),
  ],
  timings: [
    { firstTokenMs: 100, totalMs: 500 },
    { firstTokenMs: 100, totalMs: 500 },
  ],
  warmupMs: 500,
};

const model = (): ModelHandle => ({
  dispose: mock(async () => undefined),
  encodePrompt: () => [1, 2, 3],
  generate: () => (async function* () {})(),
  warmup: mock(async () => undefined),
});

const depsFor = (overrides: Partial<ReaderDependencies> = {}): ReaderDependencies => ({
  assignGlobals: mock(),
  env: {},
  exists: mock(async () => false),
  fetch: mock(async () => new Response('')),
  hashFile: mock(async () => ''),
  hashText: mock(() => VENDORED_BUNDLE_SHA256),
  home: '/home/reader',
  importSource: mock(async () => ({ Gemma4Mobile: { load: mock(async () => model()) } })),
  importTokenizers: mock(async () => fakeTokenizer() as never),
  importWebgpu: mock(async () => ({ create: mock(), globals: {} })),
  installNavigatorGpu: mock(),
  log: mock(),
  mkdir: mock(async () => undefined),
  now: mock(() => 0),
  openLocalFile: mock(async () => undefined),
  readText: mock(withConfig(() => '')),
  readVendoredBundle: mock(async () => ''),
  rename: mock(async () => undefined),
  symlink: mock(async () => undefined),
  totalMemory: () => 38654705664,
  writeBody: mock(async () => undefined),
  writeText: mock(async () => undefined),
  ...overrides,
});

const { answerThroughHost } = await import('../../../../scripts/loom/runtime/host-client.js');

const bundlePath = '/in/bundle.json';

const bundle = JSON.stringify({
  document: 'Rule one.',
  instructions: 'Output one exact answer line.',
  prompts: [
    { query: 'Q1?\nA) alpha\nB) beta', query_id: 'q1', run: 1 },
    { query: 'Q1?\nA) alpha\nB) beta', query_id: 'q1', run: 2 },
    { query: 'Q2?\nA) alpha\nB) beta', query_id: 'q2', run: 1 },
  ],
});

const connectFor = (
  frame: unknown,
  handler?: (frame: unknown) => void,
): { readonly close: ReturnType<typeof mock>; readonly request: ReturnType<typeof mock> } => {
  const close = mock(async () => undefined);
  const request = mock(async (sent: unknown) => {
    handler?.(sent);
    return frame;
  });
  return { close, request };
};

describe('answerThroughHost', () => {
  test('writes byte-identical answers and raw replies from the host frame', async () => {
    const writes = new Map<string, string>();
    const connection = connectFor(hostFrame);
    const deps = depsFor({
      connectHost: mock(async () => ({
        close: connection.close,
        request: connection.request,
      })),
      readText: mock(async (target: string) => (target === bundlePath ? bundle : '')),
      writeText: mock(async (target: string, content: string) => {
        writes.set(target, content);
      }),
    });

    expect(
      await answerThroughHost(
        deps,
        '/run/host.sock',
        JSON.parse(bundle),
        '/out/answers.jsonl',
        '/out/raw.jsonl',
      ),
    ).toBe(EXIT_CODES.answered);
    expect(writes.get('/out/answers.jsonl')).toBe([...hostFrame.lines, ''].join('\n'));
    expect(writes.get('/out/raw.jsonl')).toBe([...hostFrame.rawLines, ''].join('\n'));
  });

  test('sends the bundle to the host and closes the connection afterwards', async () => {
    const connection = connectFor(hostFrame);
    const deps = depsFor({
      connectHost: mock(async (socket: string) => {
        expect(socket).toBe('/run/host.sock');
        return { close: connection.close, request: connection.request };
      }),
    });

    await answerThroughHost(deps, '/run/host.sock', JSON.parse(bundle), '/out/a.jsonl', undefined);

    expect(connection.request).toHaveBeenCalledTimes(1);
    expect(connection.request.mock.calls[0]?.[0]).toEqual({ bundle: JSON.parse(bundle) });
    expect(connection.close).toHaveBeenCalledTimes(1);
  });

  test('logs exactly one GPU-ready line in the embedded format', async () => {
    const logs: string[] = [];
    const connection = connectFor(hostFrame);
    const deps = depsFor({
      connectHost: mock(async () => ({ close: connection.close, request: connection.request })),
      log: (message: string) => {
        logs.push(message);
      },
    });

    await answerThroughHost(deps, '/run/host.sock', JSON.parse(bundle), '/out/a.jsonl', undefined);

    expect(logs).toHaveLength(1);
    expect(logs[0]).toBe(
      'GPU ready; context 19/8192 tokens; answered 3 probes from 2 queries; load 2.000 s, '
        + 'warmup 0.500 s, total 3.400 s; last query first token 0.100 s, total 0.500 s; '
        + `model revision ${MODEL_SHA}; runtime bundle ${VENDORED_BUNDLE_SHA256}`,
    );
  });

  test('writes only the answers file when no raw-replies path is given', async () => {
    const writes = new Map<string, string>();
    const connection = connectFor(hostFrame);
    const deps = depsFor({
      connectHost: mock(async () => ({ close: connection.close, request: connection.request })),
      writeText: mock(async (target: string, content: string) => {
        writes.set(target, content);
      }),
    });

    await answerThroughHost(deps, '/run/host.sock', JSON.parse(bundle), '/out/a.jsonl', undefined);

    expect(writes.has('/out/a.jsonl')).toBe(true);
    expect(writes.size).toBe(1);
  });

  test('fails with a missing-dependency reason when no connectHost is injected', async () => {
    const deps = depsFor({ connectHost: undefined });

    expect(
      answerThroughHost(deps, '/run/host.sock', JSON.parse(bundle), '/out/a.jsonl', undefined),
    ).rejects.toMatchObject({ exitCode: EXIT_CODES.missingDependency });
  });

  test('dispatches run with --host to the host client and skips the embedded path', async () => {
    const writes = new Map<string, string>();
    const connection = connectFor(hostFrame);
    const deps = depsFor({
      connectHost: mock(async () => ({ close: connection.close, request: connection.request })),
      readText: mock(async (target: string) => (target === bundlePath ? bundle : '')),
      writeText: mock(async (target: string, content: string) => {
        writes.set(target, content);
      }),
    });
    const { run } = await import('../../../../scripts/loom/runtime/index.js');

    expect(
      await run(
        ['--host', '/run/host.sock', '--raw-replies', '/out/raw.jsonl', bundlePath, '/out/a.jsonl'],
        deps,
      ),
    ).toBe(EXIT_CODES.answered);
    expect(writes.get('/out/a.jsonl')).toBe([...hostFrame.lines, ''].join('\n'));
    expect(deps.importSource).not.toHaveBeenCalled();
    expect(deps.importWebgpu).not.toHaveBeenCalled();
  });
});

describe('answerThroughHost failures', () => {
  const failingDeps = (
    connection: {
      readonly close: ReturnType<typeof mock>;
      readonly request: ReturnType<typeof mock>;
    },
    writes: Map<string, string>,
  ): ReaderDependencies =>
    depsFor({
      connectHost: mock(async () => ({ close: connection.close, request: connection.request })),
      writeText: mock(async (target: string, content: string) => {
        writes.set(target, content);
      }),
    });

  test.each([
    ['too-long', EXIT_CODES.tooLong],
    ['integrity', EXIT_CODES.integrity],
    ['failure', EXIT_CODES.failure],
    ['no-adapter', EXIT_CODES.noAdapter],
    ['rejected', EXIT_CODES.rejected],
    ['missing-dependency', EXIT_CODES.missingDependency],
    ['an unknown reason', EXIT_CODES.failure],
  ])('maps a host %s error frame to its reader exit code', async (reason, exitCode) => {
    const connection = connectFor({ error: { message: 'host refused', reason } });
    const writes = new Map<string, string>();
    const deps = failingDeps(connection, writes);

    expect(
      answerThroughHost(deps, '/run/host.sock', JSON.parse(bundle), '/out/a.jsonl', undefined),
    ).rejects.toMatchObject({ exitCode, message: 'host refused' });
    expect(writes.size).toBe(0);
    expect(connection.close).toHaveBeenCalledTimes(1);
  });

  test('closes the connection and writes nothing when the request fails', async () => {
    const connection = connectFor(hostFrame);
    const failing = {
      close: connection.close,
      request: mock(async () => {
        throw new Error('socket closed');
      }),
    };
    const writes = new Map<string, string>();
    const deps = failingDeps(failing, writes);

    expect(
      answerThroughHost(deps, '/run/host.sock', JSON.parse(bundle), '/out/a.jsonl', undefined),
    ).rejects.toThrow('socket closed');
    expect(writes.size).toBe(0);
    expect(connection.close).toHaveBeenCalledTimes(1);
  });
});
