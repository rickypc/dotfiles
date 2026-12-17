import { describe, expect, mock, test } from 'bun:test';
import * as realFsPromises from 'node:fs/promises';
import * as realOs from 'node:os';
import path from 'node:path';
import realTls from 'node:tls';
import type { HostSocket } from '../../../../scripts/evals/reader/host.js';
import type {
  ChatMessage,
  ModelHandle,
  ReaderBundle,
  ReaderDependencies,
} from '../../../../scripts/evals/reader/index.js';
import * as realReader from '../../../../scripts/evals/reader/index.js';
import * as realVendor from '../../../../scripts/evals/reader/vendor-bundle.js';
import { withConfig } from '../../../helper/model-config.js';

interface FakeNetSocket {
  readonly destroy: () => void;
  readonly emit: (event: string, payload?: unknown) => void;
  readonly end: () => void;
  readonly on: (event: string, listener: (payload?: unknown) => void) => void;
  readonly writes: readonly Buffer[];
}

interface FakeSocket extends HostSocket {
  readonly emit: (event: string, payload?: unknown) => void;
  readonly frames: unknown[];
}

interface FakeSocket extends HostSocket {
  readonly emit: (event: string, payload?: unknown) => void;
  readonly frames: unknown[];
}

interface ModelOptions {
  readonly encodeByPromptLength?: boolean;
  readonly encodeLength?: number;
  readonly exploding?: boolean;
  readonly held?: boolean;
}

// Real modules are pinned so no divergent double leaks into other same-process files; the host
// tests inject fakes for every live boundary (listen, stdin, unlink, deps) and never open one.
const fsMkdir = mock(async () => undefined);
const fsRename = mock(async () => undefined);
const fsSymlink = mock(async () => undefined);
const fsUnlink = mock(async () => undefined);

mock.module('node:fs/promises', () => ({
  ...realFsPromises,
  mkdir: fsMkdir,
  rename: fsRename,
  symlink: fsSymlink,
  unlink: fsUnlink,
}));
let netCreate: ((onConnection: (socket: unknown) => void) => unknown) | undefined;

mock.module('node:net', () => ({
  createServer: (onConnection: (socket: unknown) => void) => {
    if (netCreate === undefined) {
      throw new Error('host tests must inject a fake listen factory or a net server');
    }
    return netCreate(onConnection);
  },
}));
mock.module('node:os', () => ({ ...realOs }));
mock.module('node:path', () => ({ default: path }));
mock.module('node:tls', () => ({ ...realTls, default: realTls }));
mock.module('webgpu', () => ({ create: mock(), globals: {} }));
mock.module('../../../../scripts/evals/reader/index.js', () => realReader);

const { createFrameDecoder, encodeFrame, main, parseHostArguments, runHostMain, serveHost } =
  await import('../../../../scripts/evals/reader/host.js');

test('encode and decode round-trip one frame', () => {
  const frame = { bundle: { document: 'doc', instructions: 'Answer.', prompts: [] } };
  expect(createFrameDecoder()(encodeFrame(frame))).toEqual([frame]);
});

test('re-assembles a frame split across data events', () => {
  const decode = createFrameDecoder();
  const frame = encodeFrame({ close: true });
  const mid = Math.max(1, frame.length - 2);
  expect(decode(frame.subarray(0, mid))).toEqual([]);
  expect(decode(frame.subarray(mid))).toEqual([{ close: true }]);
});

test('decodes coalesced frames in order and holds a trailing partial', () => {
  const decode = createFrameDecoder();
  const first = { bundle: { document: 'a', instructions: 'i', prompts: [] } };
  const second = { close: true };
  expect(decode(Buffer.concat([encodeFrame(first), encodeFrame(second)]))).toEqual([first, second]);
  expect(decode(encodeFrame(first).subarray(0, 3))).toEqual([]);
  expect(decode(encodeFrame(first).subarray(3))).toEqual([first]);
});

describe('parseHostArguments', () => {
  test('parses the canonical flag set', () => {
    expect(
      parseHostArguments(['--socket', '/run/host.sock', '--instances', '3', '--capacity', '8192']),
    ).toEqual({ capacity: 8192, instances: 3, socketPath: '/run/host.sock' });
  });

  test.each([
    ['a missing flag', ['--socket', '/run/host.sock', '--instances', '2']],
    ['a non-absolute socket', ['--socket', 'host.sock', '--instances', '2', '--capacity', '1024']],
    [
      'a zero instance count',
      ['--socket', '/run/host.sock', '--instances', '0', '--capacity', '1024'],
    ],
    [
      'a non-integer count',
      ['--socket', '/run/host.sock', '--instances', 'x', '--capacity', '1024'],
    ],
    [
      'a non-integer capacity',
      ['--socket', '/run/host.sock', '--instances', '2', '--capacity', 'y'],
    ],
    [
      'a duplicated flag',
      ['--socket', '/a', '--socket', '/b', '--instances', '2', '--capacity', '1024'],
    ],
    [
      'a trailing positional',
      ['--socket', '/s', '--instances', '2', '--capacity', '1024', 'extra'],
    ],
    ['an empty argument list', []],
  ])('rejects %s', (_name, args) => {
    expect(parseHostArguments(args)).toBeUndefined();
  });
});

const MODEL_SHA = realReader.MODEL_REVISION;
const CONFIG_OID = 'b'.repeat(40);
const LFS_OID = 'a'.repeat(64);
const REPO = '/cache/hub/models--google--gemma-4-E2B-it-qat-mobile-transformers';

const modelTree = [
  { oid: CONFIG_OID, path: 'config.json', size: 5, type: 'file' },
  { lfs: { oid: LFS_OID }, oid: 'x'.repeat(40), path: 'model.safetensors', size: 10, type: 'file' },
];

const ROUTER_BUNDLE: ReaderBundle = {
  document: 'Skill catalog.',
  instructions: 'Pick one skill name.',
  names: ['alpha', 'beta'],
  prompts: [{ query: 'Q1?', query_id: 'q1', run: 1 }],
};

const makeModel = (options: ModelOptions = {}): ModelHandle => ({
  dispose: mock(async () => undefined),
  encodePrompt:
    options.encodeByPromptLength === true
      ? mock((messages: readonly ChatMessage[]) =>
          Array.from({ length: (messages.at(-1)?.content ?? '').length }, (_, index) => index),
        )
      : mock(() => Array.from({ length: options.encodeLength ?? 3 }, (_, index) => index)),
  generate: mock(() =>
    (async function* () {
      if (options.held === true) {
        await new Promise<void>((resolve) => {
          gateResolvers.push(resolve);
        });
      }
      if (options.exploding === true) {
        throw new Error('gpu exploded');
      }
      yield { text: 'a' };
      yield { text: 'alpha' };
    })(),
  ),
  warmup: mock(async () => undefined),
});

const makeNetServer = () => {
  let connectionCallback: ((socket: unknown) => void) | undefined;
  const sockets: FakeNetSocket[] = [];
  const server = {
    close: (callback: () => void) => {
      for (const socket of sockets) {
        socket.destroy();
      }
      callback();
    },
    listen: (_path: string, callback: () => void) => {
      callback();
    },
    on: (_event: string, _listener: (payload?: unknown) => void) => undefined,
    once: (_event: string, _listener: (payload?: unknown) => void) => undefined,
  };
  netCreate = (onConnection) => {
    connectionCallback = onConnection;
    return server;
  };
  return {
    connect: (): FakeNetSocket => {
      const handlers = new Map<string, Array<(payload?: unknown) => void>>();
      const frameWrites: Buffer[] = [];
      const socket: FakeNetSocket = {
        destroy: () => undefined,
        emit: (event, payload) => {
          for (const listener of handlers.get(event) ?? []) {
            listener(payload);
          }
        },
        end: () => undefined,
        on: (event, listener) => {
          handlers.set(event, [...(handlers.get(event) ?? []), listener]);
        },
        writes: frameWrites,
      };
      Object.defineProperty(socket, 'write', {
        value: (frame: Buffer) => {
          frameWrites.push(frame);
        },
      });
      sockets.push(socket);
      connectionCallback?.(socket);
      return socket;
    },
    server,
  };
};

const makeSocket = (): FakeSocket => {
  const frames: unknown[] = [];
  const listeners = new Map<string, Array<(payload?: unknown) => void>>();
  const decoder = createFrameDecoder();
  return {
    emit: (event, payload) => {
      for (const listener of listeners.get(event) ?? []) {
        listener(payload);
      }
    },
    end: mock(() => undefined),
    frames,
    on: (event, listener) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    },
    write: mock((frame: Buffer) => {
      frames.push(...decoder(frame));
    }),
  };
};

const makeListen = () => {
  const closes = mock(async () => undefined);
  let errorListener: ((error: unknown) => void) | undefined;
  let onConnection: ((socket: FakeSocket) => void) | undefined;
  return {
    closes,
    connect: (): FakeSocket => {
      const socket = makeSocket();
      onConnection?.(socket);
      return socket;
    },
    emitError: (error: unknown) => errorListener?.(error),
    listen: (connect: (socket: FakeSocket) => void) => {
      onConnection = connect;
      return {
        close: closes,
        listening: Promise.resolve(),
        onError: (listener: (error: unknown) => void) => {
          errorListener = listener;
        },
      };
    },
  };
};

const makeStdin = () => {
  const listeners = new Map<string, Array<() => void>>();
  return {
    emit: (event: 'close' | 'end') => {
      for (const listener of listeners.get(event) ?? []) {
        listener();
      }
    },
    on: (event: 'close' | 'end', listener: () => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    },
  };
};

let gateResolvers: Array<() => void> = [];

const makeHarness = (queuedModels: ModelHandle[]) => {
  const files = new Map<string, { hash: string; size: number }>([
    [`${REPO}/blobs/${CONFIG_OID}`, { hash: CONFIG_OID, size: 5 }],
    [`${REPO}/blobs/${LFS_OID}`, { hash: LFS_OID, size: 10 }],
  ]);
  gateResolvers = [];
  const logs: string[] = [];
  const deps: ReaderDependencies = {
    assignGlobals: mock(),
    env: { HF_HOME: '/cache' },
    exists: mock(async (target: string) => files.has(target)),
    fetch: mock(async (input: URL | RequestInfo) =>
      String(input).includes(`/tree/${MODEL_SHA}`)
        ? Response.json(modelTree)
        : new Response('payload'),
    ),
    freeMemory: () => 38654705664,
    hashFile: mock(async (target: string) => files.get(target)?.hash ?? 'missing'),
    hashText: mock(() => realVendor.VENDORED_BUNDLE_SHA256),
    home: '/home/reader',
    importSource: mock(async () => ({
      Gemma4Mobile: { load: mock(async () => queuedModels.shift() as ModelHandle) },
    })),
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
    openLocalFile: mock(async (target: string) =>
      target.endsWith('/model.safetensors')
        ? { body: () => 'body', size: 10 }
        : files.has(target)
          ? { body: () => 'body', size: files.get(target)?.size ?? 0 }
          : undefined,
    ),
    readText: withConfig(() => ''),
    readVendoredBundle: mock(async () => 'bundle-source'),
    rename: mock(async () => undefined),
    symlink: mock(async () => undefined),
    writeBody: mock(async () => undefined),
    writeText: mock(async () => undefined),
  };
  return { deps, files, gateResolvers, logs };
};

const serveWith = (
  queuedModels: ModelHandle[],
  overrides: { readonly capacity?: number; readonly instances?: number } = {},
) => {
  const harness = makeHarness(queuedModels);
  const fakeListen = makeListen();
  const fakeStdin = makeStdin();
  const serving = serveHost({
    capacity: overrides.capacity ?? 1024,
    deps: harness.deps,
    instances: overrides.instances ?? 2,
    listen: fakeListen.listen,
    socketPath: '/tmp/run/host.sock',
    stdin: fakeStdin,
  });
  return { fakeListen, fakeStdin, harness, serving };
};

const settle = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) {
    await Bun.sleep(0);
  }
};

describe('serveHost shutdown paths', () => {
  test('exits on stdin EOF with a clean socket teardown', async () => {
    const { fakeListen, fakeStdin, serving } = serveWith([]);
    fakeStdin.emit('end');
    await serving;
    expect(fakeListen.closes).toHaveBeenCalled();
    expect(fsUnlink).toHaveBeenCalledWith('/tmp/run/host.sock');
  });

  test('exits on parent close the same way', async () => {
    const { fakeListen, fakeStdin, serving } = serveWith([]);
    fakeStdin.emit('close');
    await serving;
    expect(fakeListen.closes).toHaveBeenCalled();
    expect(fsUnlink).toHaveBeenCalledWith('/tmp/run/host.sock');
  });

  test('answers a close frame and then shuts down', async () => {
    const { fakeListen, serving } = serveWith([]);
    const socket = fakeListen.connect();
    socket.emit('data', encodeFrame({ close: true }));
    await serving;
    expect(socket.frames).toEqual([{ closed: true }]);
    expect(fakeListen.closes).toHaveBeenCalled();
    expect(fsUnlink).toHaveBeenCalledWith('/tmp/run/host.sock');
  });

  test('shuts down when the socket server errors', async () => {
    const { fakeListen, serving } = serveWith([]);
    fakeListen.emitError(new Error('boom'));
    await serving;
    expect(fakeListen.closes).toHaveBeenCalled();
    expect(fsUnlink).toHaveBeenCalledWith('/tmp/run/host.sock');
  });

  test('rejects a non-positive instance or capacity count before listening', async () => {
    const badInstances = serveWith([], { instances: 0 });
    expect(badInstances.serving).rejects.toThrow('instances');
    const badCapacity = serveWith([]);
    const rejecting = serveHost({
      capacity: 0,
      deps: badCapacity.harness.deps,
      instances: 2,
      listen: badCapacity.fakeListen.listen,
      socketPath: '/tmp/run/host.sock',
      stdin: badCapacity.fakeStdin,
    });
    expect(rejecting).rejects.toThrow('capacity');
  });

  test('shuts down once when stdin ends and then closes', async () => {
    const { fakeListen, fakeStdin, serving } = serveWith([]);
    fsUnlink.mockImplementationOnce(async () => {
      throw new Error('socket already gone');
    });
    fakeStdin.emit('end');
    fakeStdin.emit('close');
    await serving;
    expect(fakeListen.closes).toHaveBeenCalledTimes(1);
    expect(fsUnlink).toHaveBeenCalledWith('/tmp/run/host.sock');
  });
});

describe('serveHost requests', () => {
  test('serves one bundle through the real load and answer path', async () => {
    const { fakeListen, fakeStdin, harness, serving } = serveWith([makeModel()]);
    const socket = fakeListen.connect();
    socket.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(socket.frames).toEqual([
      {
        context: { capacity: 1024, needed: 3 + realReader.ROUTER_MAX_NEW_TOKENS },
        generationMs: 0,
        lines: ['{"skill_name":"alpha","query_id":"q1","run":1}'],
        loadMs: 0,
        provenance: {
          blobs: [`config.json:${CONFIG_OID}`, `model.safetensors:${LFS_OID}`],
          bundleSha256: realVendor.VENDORED_BUNDLE_SHA256,
          modelRevision: MODEL_SHA,
        },
        rawLines: ['{"query_id":"q1","raw_reply":"alpha","run":1}'],
        timings: [{ firstTokenMs: 0, totalMs: 0 }],
        warmupMs: 0,
      },
    ]);
    expect(harness.logs.join('\n')).not.toContain('GPU ready;');
    fakeStdin.emit('end');
    await serving;
  });

  test('reuses one loaded instance across sequential requests', async () => {
    const queue = [makeModel()];
    const { fakeListen, fakeStdin, serving } = serveWith(queue);
    for (let index = 0; index < 2; index += 1) {
      const socket = fakeListen.connect();
      socket.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
      await settle();
      expect(socket.frames).toHaveLength(1);
      expect(socket.frames[0]).toHaveProperty('lines');
    }
    expect(queue).toHaveLength(0);
    fakeStdin.emit('end');
    await serving;
  });

  test('grows a slot to the capacity a larger document needs and disposes the smaller instance', async () => {
    const small = makeModel();
    const large = makeModel();
    const queue = [small, large];
    const { fakeListen, fakeStdin, serving } = serveWith(queue, { capacity: 16384, instances: 1 });
    const larger: ReaderBundle = { ...ROUTER_BUNDLE, document: 'catalog line. '.repeat(2000) };
    for (const bundle of [ROUTER_BUNDLE, larger, ROUTER_BUNDLE]) {
      const socket = fakeListen.connect();
      socket.emit('data', encodeFrame({ bundle }));
      await settle();
      expect(socket.frames[0]).toHaveProperty('lines');
    }
    expect(small.dispose).toHaveBeenCalledTimes(1);
    expect(queue).toHaveLength(0);
    fakeStdin.emit('end');
    await serving;
  });
  test('never loads more instances than the pool size', async () => {
    const queue = [makeModel(), makeModel()];
    const { fakeListen, fakeStdin, serving } = serveWith(queue);
    const first = fakeListen.connect();
    const second = fakeListen.connect();
    first.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    second.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(queue).toHaveLength(0);
    const third = fakeListen.connect();
    third.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(third.frames[0]).toHaveProperty('lines');
    fakeStdin.emit('end');
    await serving;
  });

  test('queues a request until a busy slot releases', async () => {
    const { fakeListen, fakeStdin, harness, serving } = serveWith([makeModel({ held: true })], {
      instances: 1,
    });
    const first = fakeListen.connect();
    first.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(harness.gateResolvers).toHaveLength(1);
    const second = fakeListen.connect();
    second.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(harness.gateResolvers).toHaveLength(1);
    harness.gateResolvers[0]?.();
    await settle();
    expect(first.frames[0]).toHaveProperty('lines');
    expect(harness.gateResolvers).toHaveLength(2);
    harness.gateResolvers[1]?.();
    await settle();
    expect(second.frames[0]).toHaveProperty('lines');
    fakeStdin.emit('end');
    await serving;
  });
});

describe('serveHost error handling', () => {
  test('answers an oversized bundle with a too-long error and keeps the slot', async () => {
    const { fakeListen, fakeStdin, serving } = serveWith([
      makeModel({ encodeLength: 2000 }),
      makeModel(),
    ]);
    const first = fakeListen.connect();
    first.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    const failure = first.frames[0] as { error: { message: string; reason: string } };
    expect(failure.error.reason).toBe('too-long');
    expect(failure.error.message).toContain('context capacity is 1024');
    const second = fakeListen.connect();
    second.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(second.frames[0]).toHaveProperty('lines');
    fakeStdin.emit('end');
    await serving;
  });

  test('survives a generation error and keeps serving error frames', async () => {
    const { fakeListen, fakeStdin, serving } = serveWith([makeModel({ exploding: true })]);
    const first = fakeListen.connect();
    first.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(first.frames[0]).toEqual({
      error: { message: 'gpu exploded', reason: 'failure' },
    });
    const second = fakeListen.connect();
    second.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(second.frames[0]).toHaveProperty('error');
    fakeStdin.emit('end');
    await serving;
  });

  test('disposes every loaded instance on shutdown', async () => {
    const model = makeModel();
    const { fakeListen, fakeStdin, serving } = serveWith([model]);
    const socket = fakeListen.connect();
    socket.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(socket.frames).toHaveLength(1);
    fakeStdin.emit('end');
    await serving;
    expect(model.dispose).toHaveBeenCalled();
    expect(fsUnlink).toHaveBeenCalledWith('/tmp/run/host.sock');
  });
});

describe('serveHost frame guard rails', () => {
  test('ends a connection that sends an undecodable frame', async () => {
    const { fakeListen, fakeStdin, serving } = serveWith([]);
    const socket = fakeListen.connect();
    const header = Buffer.alloc(4);
    header.writeUInt32BE(8, 0);
    socket.emit('data', Buffer.concat([header, Buffer.from('not-json')]));
    await settle();
    expect(socket.end).toHaveBeenCalled();
    fakeStdin.emit('end');
    await serving;
  });

  test('answers a frame without a bundle and ends the connection', async () => {
    const { fakeListen, fakeStdin, serving } = serveWith([]);
    const socket = fakeListen.connect();
    socket.emit('data', encodeFrame({ nonsense: true }));
    await settle();
    expect(socket.frames).toEqual([
      { error: { message: 'The host request needs a bundle.', reason: 'failure' } },
    ]);
    expect(socket.end).toHaveBeenCalled();
    fakeStdin.emit('end');
    await serving;
  });

  test('ends a connection that errors mid-flight', async () => {
    const { fakeListen, fakeStdin, serving } = serveWith([]);
    const socket = fakeListen.connect();
    socket.emit('error', new Error('reset'));
    await settle();
    expect(socket.end).toHaveBeenCalled();
    fakeStdin.emit('end');
    await serving;
  });

  test('ignores a non-object data payload without ending the connection', async () => {
    const { fakeListen, fakeStdin, serving } = serveWith([]);
    const socket = fakeListen.connect();
    socket.emit('data', 42);
    await settle();
    expect(socket.end).not.toHaveBeenCalled();
    expect(socket.frames).toEqual([]);
    fakeStdin.emit('end');
    await serving;
  });

  test('rejects a relative socket path', async () => {
    const harness = makeHarness([]);
    expect(
      serveHost({
        capacity: 1024,
        deps: harness.deps,
        instances: 1,
        listen: makeListen().listen,
        socketPath: 'host.sock',
        stdin: makeStdin(),
      }),
    ).rejects.toThrow('absolute');
  });

  test('rejects an oversized request after the instance is loaded and keeps the slot', async () => {
    const { fakeListen, fakeStdin, serving } = serveWith([
      makeModel({ encodeByPromptLength: true }),
    ]);
    const first = fakeListen.connect();
    first.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(first.frames[0]).toHaveProperty('lines');
    const second = fakeListen.connect();
    second.emit(
      'data',
      encodeFrame({
        bundle: {
          ...ROUTER_BUNDLE,
          prompts: [{ query: 'Q?'.repeat(2000), query_id: 'q1', run: 1 }],
        },
      }),
    );
    await settle();
    const failure = second.frames[0] as { error: { message: string; reason: string } };
    expect(failure.error.reason).toBe('too-long');
    fakeStdin.emit('end');
    await serving;
  });

  test('answers queued requests with a shutdown error when the host closes', async () => {
    const { fakeListen, fakeStdin, harness, serving } = serveWith([makeModel({ held: true })], {
      instances: 1,
    });
    const first = fakeListen.connect();
    first.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    const second = fakeListen.connect();
    second.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(harness.gateResolvers).toHaveLength(1);
    fakeStdin.emit('end');
    await serving;
    await settle();
    expect(second.frames[0]).toEqual({
      error: { message: 'The model host is shutting down.', reason: 'failure' },
    });
    harness.gateResolvers[0]?.();
    await settle();
  });
});

describe('the default net listener', () => {
  test('serves a bundle through netListen and cleans up on shutdown', async () => {
    const net = makeNetServer();
    const harness = makeHarness([makeModel()]);
    const fakeStdin = makeStdin();
    const serving = serveHost({
      capacity: 1024,
      deps: harness.deps,
      instances: 1,
      socketPath: '/tmp/run/host.sock',
      stdin: fakeStdin,
    });
    await settle();
    const socket = net.connect();
    socket.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(socket.writes).toHaveLength(1);
    fakeStdin.emit('end');
    await serving;
    expect(fsUnlink).toHaveBeenCalledWith('/tmp/run/host.sock');
  });
});

describe('runHostMain', () => {
  test('does nothing when this module is not the entry point', () => {
    expect(runHostMain([], false)).toBeUndefined();
  });

  test('serves and answers through main with injected overrides', async () => {
    const harness = makeHarness([makeModel()]);
    const fakeListen = makeListen();
    const fakeStdin = makeStdin();
    const exiting = main(
      ['--socket', '/tmp/run/host.sock', '--instances', '1', '--capacity', '1024'],
      { deps: harness.deps, listen: fakeListen.listen, stdin: fakeStdin },
    );
    await settle();
    const socket = fakeListen.connect();
    socket.emit('data', encodeFrame({ bundle: ROUTER_BUNDLE }));
    await settle();
    expect(socket.frames).toHaveLength(1);
    fakeStdin.emit('end');
    expect(await exiting).toBe(realReader.EXIT_CODES.answered);
    expect(fakeListen.closes).toHaveBeenCalled();
    expect(fsUnlink).toHaveBeenCalledWith('/tmp/run/host.sock');
  });

  test('reports a usage failure and sets the exit code when main rejects', async () => {
    const errors: string[] = [];
    const originalError = console.error;
    const originalExitCode = process.exitCode;
    console.error = (message: unknown) => {
      errors.push(String(message));
    };
    runHostMain(['--nope'], true);
    await settle();
    const exitCode = process.exitCode;
    console.error = originalError;
    process.exitCode = originalExitCode;
    expect(errors.join('\n')).toContain('Usage:');
    expect(exitCode).toBe(1);
  });
});
