import { unlink } from 'node:fs/promises';
import { createServer, type Socket as NetSocket } from 'node:net';
import path from 'node:path';
import { READER_REASONS } from './exit-reasons.js';
import {
  answerAll,
  buildMessages,
  defaultDependencies,
  EXIT_CODES,
  loadForPool,
  MAX_CONTEXT_TOKENS,
  MAX_NEW_TOKENS,
  type ModelHandle,
  type Provenance,
  type ReaderBundle,
  type ReaderDependencies,
  ReaderError,
  ROUTER_MAX_NEW_TOKENS,
} from './index.js';

export interface HostAnswerFrame {
  readonly context: { readonly capacity: number; readonly needed: number };
  readonly generationMs: number;
  readonly lines: readonly string[];
  readonly loadMs: number;
  readonly provenance: Provenance;
  readonly rawLines: readonly string[];
  readonly timings: readonly HostQueryTiming[];
  readonly warmupMs: number;
}

export interface HostErrorFrame {
  readonly error: { readonly message: string; readonly reason: string };
}

export type HostListen = (onConnection: (socket: HostSocket) => void) => {
  readonly close: () => Promise<void>;
  readonly onError: (listener: (error: unknown) => void) => void;
  readonly listening: Promise<void>;
};

export interface HostOptions {
  readonly capacity: number;
  readonly deps: ReaderDependencies;
  readonly instances: number;
  readonly listen?: HostListen;
  readonly socketPath: string;
  readonly stdin?: HostStdin;
}

export interface HostQueryTiming {
  readonly firstTokenMs: number;
  readonly totalMs: number;
}

export interface HostRequestFrame {
  readonly bundle?: ReaderBundle;
  readonly close?: boolean;
}

export type HostResponseFrame = HostAnswerFrame | HostErrorFrame;

interface HostRuntime {
  readonly capacity: number;
  closed: boolean;
  readonly deps: ReaderDependencies;
  readonly shutdown: (reason: string) => Promise<void>;
  readonly slots: readonly HostSlot[];
  readonly waiters: Array<() => void>;
}

type HostServer = ReturnType<HostListen>;

interface HostSlot {
  busy: boolean;
  load: Promise<void> | undefined;
  loadMs: number;
  model: ModelHandle | undefined;
  provenance: Provenance | undefined;
  warmupMs: number;
}

export interface HostSocket {
  readonly end: () => void;
  readonly on: (event: 'close' | 'data' | 'error', listener: (payload?: unknown) => void) => void;
  readonly write: (frame: Buffer) => void;
}

export interface HostStdin {
  readonly on: (event: 'close' | 'end', listener: () => void) => void;
}

export interface MainOverrides {
  readonly deps?: ReaderDependencies;
  readonly listen?: HostListen;
  readonly stdin?: HostStdin;
}

const FRAME_HEADER_BYTES = 4;

export const createFrameDecoder = (): ((chunk: Buffer) => readonly unknown[]) => {
  let buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    const frames: unknown[] = [];
    while (buffer.length >= FRAME_HEADER_BYTES) {
      const length = buffer.readUInt32BE(0);
      if (buffer.length < FRAME_HEADER_BYTES + length) {
        break;
      }
      frames.push(
        JSON.parse(
          buffer.subarray(FRAME_HEADER_BYTES, FRAME_HEADER_BYTES + length).toString('utf8'),
        ),
      );
      buffer = buffer.subarray(FRAME_HEADER_BYTES + length);
    }
    return frames;
  };
};

export const encodeFrame = (frame: unknown): Buffer => {
  const payload = Buffer.from(JSON.stringify(frame), 'utf8');
  const header = Buffer.alloc(FRAME_HEADER_BYTES);
  header.writeUInt32BE(payload.length, 0);
  return Buffer.concat([header, payload]);
};

export const hostUsage = (): string =>
  'Usage: bun <agents-root>/scripts/evals/reader/host.ts --socket <absolute-socket-path> '
  + '--instances <positive-integer> --capacity <positive-integer-token-count>';

const loadSlot = async (
  slot: HostSlot,
  runtime: HostRuntime,
  bundle: ReaderBundle,
): Promise<void> => {
  const started = runtime.deps.now();
  const loaded = await loadForPool(runtime.deps, bundle, runtime.capacity);
  const loadedAt = runtime.deps.now();
  await loaded.model.warmup();
  slot.model = loaded.model;
  slot.provenance = loaded.provenance;
  slot.loadMs = loadedAt - started;
  slot.warmupMs = runtime.deps.now() - loadedAt;
};

const longestPromptOf = (bundle: ReaderBundle): string =>
  bundle.prompts.reduce(
    (longest, { query }) => (query.length > longest.length ? query : longest),
    '',
  );

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const neededFor = (bundle: ReaderBundle, model: ModelHandle): number =>
  model.encodePrompt(buildMessages(bundle.instructions, bundle.document, longestPromptOf(bundle)))
    .length + (bundle.names === undefined ? MAX_NEW_TOKENS : ROUTER_MAX_NEW_TOKENS);

const answerOn = async (
  runtime: HostRuntime,
  slot: HostSlot,
  bundle: ReaderBundle,
): Promise<HostResponseFrame> => {
  const model = slot.model as ModelHandle;
  const needed = neededFor(bundle, model);
  if (needed > runtime.capacity) {
    return {
      error: {
        message: `The document needs ${needed} tokens but the context capacity is ${runtime.capacity} (model limit ${MAX_CONTEXT_TOKENS}).`,
        reason: 'too-long',
      },
    };
  }
  const started = runtime.deps.now();
  const { lines, rawLines, timings } = await answerAll(model, bundle, runtime.deps);
  return {
    context: { capacity: runtime.capacity, needed },
    generationMs: runtime.deps.now() - started,
    lines,
    loadMs: slot.loadMs,
    provenance: slot.provenance as Provenance,
    rawLines,
    timings,
    warmupMs: slot.warmupMs,
  };
};

const netListen =
  (socketPath: string): HostListen =>
  (onConnection) => {
    const sockets = new Set<NetSocket>();
    const server = createServer((socket) => {
      sockets.add(socket);
      onConnection({
        end: () => socket.end(),
        on: (event, listener) => {
          socket.on(event, (payload) => listener(payload));
        },
        write: (frame) => socket.write(frame),
      });
    });
    return {
      close: async () => {
        for (const socket of sockets) {
          socket.destroy();
        }
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
        });
      },
      listening: new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(socketPath, () => resolve());
      }),
      onError: (listener) => server.on('error', listener),
    };
  };

// Leading `--flag value` pairs, each at most once; undefined means the arguments do not fit that
// shape and the caller reports the usage text.
export const parseHostArguments = (
  args: readonly string[],
):
  | { readonly capacity: number; readonly instances: number; readonly socketPath: string }
  | undefined => {
  const values = new Map<string, string>();
  let cursor = 0;
  while (cursor + 1 < args.length && !values.has(args[cursor] ?? '')) {
    values.set(args[cursor] as string, args[cursor + 1] as string);
    cursor += 2;
  }
  if (values.size !== 3 || cursor !== args.length) {
    return undefined;
  }
  const socketPath = values.get('--socket');
  const instances = Number(values.get('--instances'));
  const capacity = Number(values.get('--capacity'));
  if (
    socketPath === undefined
    || !path.isAbsolute(socketPath)
    || !Number.isInteger(instances)
    || instances < 1
    || !Number.isInteger(capacity)
    || capacity < 1
  ) {
    return undefined;
  }
  return { capacity, instances, socketPath };
};

const reasonOf = (error: unknown): string =>
  error instanceof ReaderError ? (READER_REASONS[error.exitCode] ?? 'failure') : 'failure';

const validateHostOptions = (instances: number, capacity: number, socketPath: string): void => {
  if (
    !Number.isInteger(instances)
    || instances < 1
    || !Number.isInteger(capacity)
    || capacity < 1
  ) {
    throw new ReaderError(
      'The model host needs a positive integer instances count and capacity.',
      EXIT_CODES.failure,
    );
  }
  if (!path.isAbsolute(socketPath)) {
    throw new ReaderError('The model host socket path must be absolute.', EXIT_CODES.failure);
  }
};

const wake = (waiters: Array<() => void>): void => {
  for (const waiter of waiters.splice(0)) {
    waiter();
  }
};

// Claims a free slot synchronously before any await so two concurrent requests never take one
// slot; the loop only waits when every slot is busy.
const acquireSlot = async (runtime: HostRuntime, bundle: ReaderBundle): Promise<HostSlot> => {
  const shutdownError = new ReaderError('The model host is shutting down.', EXIT_CODES.failure);
  for (;;) {
    const slot = runtime.slots.find((candidate) => !candidate.busy);
    if (slot === undefined) {
      await new Promise<void>((resolve) => {
        runtime.waiters.push(resolve);
      });
      if (runtime.closed) {
        throw shutdownError;
      }
      continue;
    }
    slot.busy = true;
    if (slot.model !== undefined) {
      return slot;
    }
    slot.load ??= loadSlot(slot, runtime, bundle);
    try {
      await slot.load;
      return slot;
    } catch (error) {
      slot.busy = false;
      slot.load = undefined;
      wake(runtime.waiters);
      throw error;
    }
  }
};

const respondTo = async (
  runtime: HostRuntime,
  bundle: ReaderBundle,
): Promise<HostResponseFrame> => {
  let slot: HostSlot | undefined;
  try {
    slot = await acquireSlot(runtime, bundle);
    return await answerOn(runtime, slot, bundle);
  } catch (error) {
    return { error: { message: messageOf(error), reason: reasonOf(error) } };
  } finally {
    if (slot !== undefined) {
      slot.busy = false;
      wake(runtime.waiters);
    }
  }
};

const dispatchFrames = (
  runtime: HostRuntime,
  socket: HostSocket,
  frames: readonly unknown[],
): void => {
  for (const frame of frames) {
    const request = frame as HostRequestFrame;
    if (request.close === true) {
      socket.write(encodeFrame({ closed: true }));
      socket.end();
      void runtime.shutdown('the parent closed the host');
      return;
    }
    if (request.bundle === undefined) {
      socket.write(
        encodeFrame({ error: { message: 'The host request needs a bundle.', reason: 'failure' } }),
      );
      socket.end();
      return;
    }
    void respondTo(runtime, request.bundle).then((response) => {
      socket.write(encodeFrame(response));
      socket.end();
    });
  }
};

const onConnectionData = (
  runtime: HostRuntime,
  socket: HostSocket,
  decode: (chunk: Buffer) => readonly unknown[],
  payload: unknown,
): void => {
  if (runtime.closed || typeof payload !== 'object' || payload === null) {
    return;
  }
  let frames: readonly unknown[];
  try {
    frames = decode(payload as Buffer);
  } catch {
    socket.end();
    return;
  }
  dispatchFrames(runtime, socket, frames);
};

const handleConnection = (runtime: HostRuntime, socket: HostSocket): void => {
  const decode = createFrameDecoder();
  socket.on('data', (payload) => onConnectionData(runtime, socket, decode, payload));
  socket.on('error', () => socket.end());
};

export const serveHost = async (options: HostOptions): Promise<void> => {
  const { capacity, deps, instances, socketPath } = options;
  validateHostOptions(instances, capacity, socketPath);
  const slots: HostSlot[] = Array.from({ length: instances }, () => ({
    busy: false,
    load: undefined,
    loadMs: 0,
    model: undefined,
    provenance: undefined,
    warmupMs: 0,
  }));
  let server: HostServer | undefined;
  let shutdownDone: (() => void) | undefined;
  const done = new Promise<void>((resolve) => {
    shutdownDone = resolve;
  });
  const waiters: Array<() => void> = [];
  const shutdown = async (reason: string): Promise<void> => {
    if (runtime.closed) {
      return;
    }
    runtime.closed = true;
    wake(waiters);
    for (const slot of slots) {
      await slot.model?.dispose?.();
    }
    await server?.close();
    await unlink(socketPath).catch(() => undefined);
    deps.log(`model host closed (${reason})`);
    shutdownDone?.();
  };
  const runtime: HostRuntime = {
    capacity,
    closed: false,
    deps,
    shutdown,
    slots,
    waiters,
  };
  server = (options.listen ?? netListen(socketPath))((socket) => handleConnection(runtime, socket));
  (options.stdin ?? process.stdin).on('end', () => void runtime.shutdown('stdin ended'));
  (options.stdin ?? process.stdin).on('close', () => void runtime.shutdown('stdin closed'));
  server.onError((error) => void runtime.shutdown(`socket error: ${messageOf(error)}`));
  await server.listening;
  deps.log(`model host listening on ${socketPath}; instances ${instances}; capacity ${capacity}`);
  await done;
};

export const main = async (
  argv: readonly string[],
  overrides: MainOverrides = {},
): Promise<number> => {
  const parsed = parseHostArguments(argv);
  if (parsed === undefined) {
    throw new ReaderError(hostUsage(), EXIT_CODES.failure);
  }
  await serveHost({
    ...parsed,
    deps: overrides.deps ?? defaultDependencies(),
    ...(overrides.listen === undefined ? {} : { listen: overrides.listen }),
    ...(overrides.stdin === undefined ? {} : { stdin: overrides.stdin }),
  });
  return EXIT_CODES.answered;
};

export const runHostMain = (argv: readonly string[], isMain: boolean): void => {
  if (!isMain) {
    return;
  }
  void main(argv).catch((error: unknown) => {
    console.error(`[objective-reader-host] ${messageOf(error)}`);
    process.exitCode = 1;
  });
};

void runHostMain(process.argv.slice(2), import.meta.main);
