import { stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { hostCommandArguments } from './concurrency.js';

type BunSpawnOptions = Parameters<typeof Bun.spawn>[0];

export interface HostDispatch<Value> {
  readonly body: (socketPath: string) => Promise<Value>;
  // The token capacity every host instance serves, taken from the runtime's own context budget.
  readonly capacity: number;
  readonly command: string;
  readonly instances: number;
  readonly ready?: () => Promise<boolean>;
  readonly socketPath: string;
  readonly spawn: HostSpawner;
  // The package root the host script resolves from.
  readonly toolsRoot: string;
}

export interface HostProcess {
  readonly exited: Promise<number>;
  readonly kill: () => void;
  readonly stdin: { end: () => void } | null;
}

export type HostSpawner = (spec: HostSpawnSpec) => HostProcess;

export interface HostSpawnSpec {
  readonly args: readonly string[];
  readonly command: string;
}

// A host owns no writes, so its stdout stays silent and stderr rides the record run's own stream.
const hostSpawnOptions = {
  stderr: 'inherit',
  stdin: 'pipe',
  stdout: 'ignore',
} as const;

export const createHostSpawner =
  (spawn: typeof Bun.spawn): HostSpawner =>
  (spec) => {
    const child = spawn({
      ...hostSpawnOptions,
      cmd: [spec.command, ...spec.args],
    } as unknown as BunSpawnOptions);
    return {
      exited: child.exited,
      kill: () => child.kill(),
      stdin: child.stdin as unknown as HostProcess['stdin'],
    };
  };

export const hostSpawner = createHostSpawner(Bun.spawn);

const HOST_READY_TIMEOUT_MS = 30_000;
const HOST_READY_POLL_MS = 25;

export const hostSocketPathFor = (workDir: string): string =>
  path.join(workDir, 'reader-host.sock');

// One argv per run: the host script, its socket, the probed instance count, and the capacity.
const hostSpec = (dispatch: HostDispatch<unknown>): HostSpawnSpec => ({
  args: hostCommandArguments({
    capacity: dispatch.capacity,
    instances: dispatch.instances,
    socketPath: dispatch.socketPath,
    toolsRoot: dispatch.toolsRoot,
  }),
  command: dispatch.command,
});

// A bound Unix socket is not a regular file, and Bun.file(path).exists() answers false for one, so
// the readiness probe asks the filesystem whether the path IS the socket the host bound.
const socketBound = async (socketPath: string): Promise<boolean> => {
  try {
    return (await stat(socketPath)).isSocket();
  } catch {
    return false;
  }
};

// The host binds its socket before it answers, so a run waits for that file inside the run temp dir.
export const hostReady = async (
  socketPath: string,
  options: {
    readonly exists?: (path: string) => Promise<boolean>;
    readonly now?: () => number;
    readonly sleep?: (milliseconds: number) => Promise<void>;
  } = {},
): Promise<boolean> => {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((milliseconds: number) => Bun.sleep(milliseconds));
  const exists = options.exists ?? socketBound;
  const deadline = now() + HOST_READY_TIMEOUT_MS;
  for (;;) {
    if (await exists(socketPath)) {
      return true;
    }
    if (now() >= deadline) {
      return false;
    }
    await sleep(HOST_READY_POLL_MS);
  }
};

// One host per record run: spawn it, serve every skill through it, then kill it and remove the
// socket in a finally so no host outlives the run that made it. A spawn or readiness failure is
// reported, never thrown, so the caller can fall back to the embedded per-process mode.
export const dispatchWithHost = async <Value>(
  dispatch: HostDispatch<Value>,
): Promise<{ readonly hostFailed: boolean; readonly value: Value | undefined }> => {
  let host: HostProcess | undefined;
  try {
    host = dispatch.spawn(hostSpec(dispatch));
  } catch {
    return { hostFailed: true, value: undefined };
  }
  const ready = dispatch.ready ?? (() => hostReady(dispatch.socketPath));
  try {
    if (!(await ready())) {
      return { hostFailed: true, value: undefined };
    }
    return { hostFailed: false, value: await dispatch.body(dispatch.socketPath) };
  } finally {
    try {
      host.stdin?.end();
    } catch {
      // A host whose stdin already ended still needs the rest of the teardown.
    }
    try {
      host.kill();
    } catch {
      // A kill that fails must not skip the exit wait or the socket unlink.
    }
    await host.exited.catch(() => undefined);
    await unlink(dispatch.socketPath).catch(() => undefined);
  }
};
