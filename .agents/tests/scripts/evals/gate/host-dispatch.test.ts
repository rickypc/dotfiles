import { describe, expect, mock, test } from 'bun:test';
import { createServer } from 'node:net';
import path from 'node:path';
import type { HostSpawnSpec } from '../../../../scripts/evals/gate/host-dispatch.js';
import {
  createHostSpawner,
  dispatchWithHost,
  hostReady,
  hostSocketPathFor,
  hostSpawner,
} from '../../../../scripts/evals/gate/host-dispatch.js';

// The host is a child process boundary, so every test injects a spawner and never opens one.
let tempCount = 0;
const fakeHost = () => {
  const stdin = { end: mock(() => undefined) };
  return {
    exited: Promise.resolve(0),
    kill: mock(() => undefined),
    stdin,
  };
};

const spawnerFor = (host: ReturnType<typeof fakeHost>, onSpawn?: (spec: HostSpawnSpec) => void) =>
  mock((spec: HostSpawnSpec) => {
    onSpawn?.(spec);
    return host;
  });

describe('createHostSpawner', () => {
  test('spawns the host with piped stdin and ignored stdout', () => {
    const host = fakeHost();
    const spawn = mock(() => host);
    const spawner = createHostSpawner(spawn as never);

    const spawned = spawner({
      args: ['--socket', '/tmp/h.sock', '--instances', '2'],
      command: 'host.ts',
    });

    expect(spawn).toHaveBeenCalledWith({
      cmd: ['host.ts', '--socket', '/tmp/h.sock', '--instances', '2'],
      stderr: 'inherit',
      stdin: 'pipe',
      stdout: 'ignore',
    });
    expect(spawned.kill).not.toBe(host.kill);
    spawned.kill();
    expect(host.kill).toHaveBeenCalledTimes(1);
    expect(spawned.exited).toBe(host.exited);
    expect(spawned.stdin).toBe(host.stdin);
  });
});

describe('hostSpawner', () => {
  test('spawns a real child process and exposes its handles', () => {
    const host = hostSpawner({
      args: ['--socket', '/tmp/host.sock', '--instances', '1'],
      command: 'true',
    });

    expect(typeof host.kill).toBe('function');
    expect(host.exited).toBeInstanceOf(Promise);
    host.kill();
  });
});

describe('dispatchWithHost', () => {
  test('serves the body through one spawned host and tears it down afterwards', async () => {
    const host = fakeHost();
    const body = mock(async () => 'served');
    const socketPath = '/run/host.sock';
    let seen: HostSpawnSpec | undefined;

    const result = await dispatchWithHost({
      body,
      capacity: 8192,
      command: 'bun',
      instances: 3,
      ready: async () => true,
      socketPath,
      spawn: spawnerFor(host, (spec) => {
        seen = spec;
      }),
      toolsRoot: '/agents',
    });

    expect(seen).toEqual({
      args: [
        path.join('/agents', 'scripts', 'evals', 'reader', 'host.ts'),
        '--socket',
        socketPath,
        '--instances',
        '3',
        '--capacity',
        '8192',
      ],
      command: 'bun',
    });
    expect(result).toEqual({ hostFailed: false, value: 'served' });
    expect(host.stdin.end).toHaveBeenCalledTimes(1);
    expect(host.kill).toHaveBeenCalledTimes(1);
  });

  test('reports a spawn failure instead of throwing so the caller can fall back', async () => {
    const result = await dispatchWithHost({
      body: async () => 'never',
      capacity: 8192,
      command: 'bun',
      instances: 2,
      ready: async () => true,
      socketPath: '/run/host.sock',
      spawn: () => {
        throw new Error('spawn failed');
      },
      toolsRoot: '/agents',
    });

    expect(result).toEqual({ hostFailed: true, value: undefined });
  });

  test('reports an unready host as a failure and still tears it down', async () => {
    const host = fakeHost();
    const result = await dispatchWithHost({
      body: async () => 'never',
      capacity: 8192,
      command: 'bun',
      instances: 2,
      ready: async () => false,
      socketPath: '/run/host.sock',
      spawn: spawnerFor(host),
      toolsRoot: '/agents',
    });

    expect(result).toEqual({ hostFailed: true, value: undefined });
    expect(host.kill).toHaveBeenCalledTimes(1);
    expect(host.stdin.end).toHaveBeenCalledTimes(1);
  });

  test('uses the real socket probe when no ready check is injected', async () => {
    const host = fakeHost();
    tempCount += 1;
    const socketPath = `${Bun.env.TMPDIR ?? '/tmp'}/host-dispatch-ready-${Date.now()}-${tempCount}`;
    const server = createServer();
    await new Promise<void>((resolve) => {
      server.listen(socketPath, () => resolve());
    });
    const body = mock(async () => 'served');

    const result = await dispatchWithHost({
      body,
      capacity: 8192,
      command: 'bun',
      instances: 2,
      socketPath,
      spawn: spawnerFor(host),
      toolsRoot: '/agents',
    });

    expect(result).toEqual({ hostFailed: false, value: 'served' });
    expect(host.kill).toHaveBeenCalledTimes(1);
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  test('tolerates a host whose exit already settled', async () => {
    const host = { ...fakeHost(), exited: Promise.reject(new Error('wait failed')) };
    const result = await dispatchWithHost({
      body: async () => 'served',
      capacity: 8192,
      command: 'bun',
      instances: 2,
      ready: async () => true,
      socketPath: '/run/host.sock',
      spawn: spawnerFor(host),
      toolsRoot: '/agents',
    });

    expect(result).toEqual({ hostFailed: false, value: 'served' });
  });
});

describe('dispatchWithHost teardown', () => {
  test('kills the host in a finally when the body fails', async () => {
    const host = fakeHost();
    const failing = dispatchWithHost({
      body: async () => {
        throw new Error('reader failed');
      },
      capacity: 8192,
      command: 'bun',
      instances: 2,
      ready: async () => true,
      socketPath: '/run/host.sock',
      spawn: spawnerFor(host),
      toolsRoot: '/agents',
    });

    expect(failing).rejects.toThrow('reader failed');
    expect(host.kill).toHaveBeenCalledTimes(1);
    expect(host.stdin.end).toHaveBeenCalledTimes(1);
  });

  test('finishes the teardown when stdin end and kill both throw', async () => {
    const stdin = {
      end: mock(() => {
        throw new Error('stdin already ended');
      }),
    };
    const kill = mock(() => {
      throw new Error('kill failed');
    });
    const host = { exited: Promise.resolve(0), kill, stdin };

    const result = await dispatchWithHost({
      body: async () => 'served',
      capacity: 8192,
      command: 'bun',
      instances: 2,
      ready: async () => true,
      socketPath: '/run/host.sock',
      spawn: spawnerFor(host),
      toolsRoot: '/agents',
    });

    expect(result).toEqual({ hostFailed: false, value: 'served' });
    expect(stdin.end).toHaveBeenCalledTimes(1);
    expect(kill).toHaveBeenCalledTimes(1);
  });
});

describe('hostReady', () => {
  test('reports ready as soon as the socket path exists', async () => {
    const socketPath = '/run/host.sock';
    let checks = 0;
    const exists = async (): Promise<boolean> => {
      checks += 1;
      return true;
    };

    expect(await hostReady(socketPath, { exists })).toBe(true);
    expect(checks).toBe(1);
  });

  test('uses the real socket probe and clock when no options are given', async () => {
    tempCount += 1;
    const socketPath = `${Bun.env.TMPDIR ?? '/tmp'}/host-ready-${Date.now()}-${tempCount}`;
    const server = createServer();
    await new Promise<void>((resolve) => {
      server.listen(socketPath, () => resolve());
    });

    expect(await hostReady(socketPath)).toBe(true);
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  test('reports unready for a path that is not a socket', async () => {
    tempCount += 1;
    const plainPath = `${Bun.env.TMPDIR ?? '/tmp'}/host-ready-plain-${Date.now()}-${tempCount}`;
    await Bun.write(plainPath, '');
    let ticks = 0;

    expect(
      await hostReady(plainPath, {
        now: () => (ticks += 1000),
        sleep: async () => undefined,
      }),
    ).toBe(false);
    expect(ticks).toBeGreaterThan(30);
  });

  test('polls with the default sleep when only the clock is injected', async () => {
    const socketPath = '/nonexistent/host.sock';
    let ticks = 0;
    // The first call sets the deadline; every later call advances one second.
    const now = (): number => {
      ticks += 1;
      return ticks === 1 ? 0 : (ticks - 1) * 1000;
    };

    expect(await hostReady(socketPath, { now })).toBe(false);
  });

  test('reports unready once the deadline passes', async () => {
    const socketPath = '/nonexistent/host.sock';
    let calls = 0;
    // The first call sets the deadline; the second reports a clock already past it.
    const now = (): number => {
      calls += 1;
      return calls === 1 ? 0 : 60_000;
    };

    expect(
      await hostReady(socketPath, { exists: async () => false, now, sleep: async () => undefined }),
    ).toBe(false);
  });

  test('polls the socket path until it exists', async () => {
    const socketPath = '/run/host.sock';
    let ticks = 0;
    const now = (): number => {
      ticks += 1;
      // The first call sets the deadline; every later call advances one second.
      return ticks === 1 ? 0 : (ticks - 1) * 1000;
    };
    let polls = 0;
    let bound = false;
    const sleep = async (): Promise<void> => {
      polls += 1;
      bound = true;
    };

    expect(await hostReady(socketPath, { exists: async () => bound, now, sleep })).toBe(true);
    expect(polls).toBe(1);
  });
});

describe('hostSocketPathFor', () => {
  test('names one socket file inside the run work directory', () => {
    expect(hostSocketPathFor('/tmp/run-1')).toBe('/tmp/run-1/reader-host.sock');
  });
});
