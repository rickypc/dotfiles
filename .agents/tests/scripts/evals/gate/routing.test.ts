import { describe, expect, mock, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path, { dirname, join } from 'node:path';
import type { HostSpawnSpec } from '../../../../scripts/evals/gate/host-dispatch.js';
import { hostSocketPathFor } from '../../../../scripts/evals/gate/host-dispatch.js';
import type { GateDependencies } from '../../../../scripts/evals/gate/index.js';
import { defaultCatalogFinalize } from '../../../../scripts/evals/gate/routing.js';
import { MAX_CONTEXT_TOKENS } from '../../../../scripts/evals/reader/index.js';
import type { CommandResult } from '../../../../utils/contracts.js';

interface RoutingHarness {
  readonly deps: GateDependencies;
  readonly host: ReturnType<typeof fakeHost>;
  readonly makeTempCalls: () => number;
  readonly readerCalls: () => readonly (readonly string[])[];
  readonly socketPath: string;
  readonly spawnSpecs: () => readonly HostSpawnSpec[];
  readonly writes: () => readonly string[];
}

// The wiring under test: one host per run, per-skill clients in probe-computed batches, the host
// torn down in a finally, and the embedded mode as the fallback. Every boundary is injected, so no
// model load, host process, or file write ever happens.
const TOOLS_ROOT = '/agents';
const INSTANCE = 2.5 * 1024 ** 3;
const HOST_SCRIPT = path.join(TOOLS_ROOT, 'scripts', 'evals', 'reader', 'host.ts');
const SKILLS = ['aidp', 'aidx', 'archify', 'biome-checker'] as const;

const bundleStdout = JSON.stringify({ document: 'doc', instructions: 'instr', prompts: [] });
const measureStdout = JSON.stringify({
  measurement: {
    trainQueries: [
      { id: 'a1', passed: true },
      { id: 'a2', passed: false },
    ],
    validation: { passedQueries: 1, totalQueries: 2 },
  },
});
const readerStderr = 'GPU ready; answered 2 probes from 2 queries; model revision r1; bundle b1';

const fakeHost = () => ({
  exited: Promise.resolve(0),
  kill: mock(() => undefined),
  stdin: { end: mock(() => undefined) },
});

const harnessFor = (options: {
  readonly freeBytes?: number;
  readonly hostFails?: boolean;
  readonly noSpawnHost?: boolean;
  readonly readerCode?: number;
  readonly spawnThrows?: boolean;
}): RoutingHarness => {
  const files = new Map<string, string>();
  const writes: string[] = [];
  const spawnSpecs: HostSpawnSpec[] = [];
  const readerCalls: string[][] = [];
  const tempDirs: string[] = [];
  const host = fakeHost();
  const work = '/run-abc';
  let makeTempCalls = 0;
  const spawn = mock((spec: HostSpawnSpec) => {
    spawnSpecs.push(spec);
    if (options.spawnThrows === true) {
      throw new Error('spawn failed');
    }
    return host;
  });
  const executor = mock(async (spec: { readonly args: readonly string[] }) => {
    if (spec.args.includes('bundle')) {
      return { code: 0, stderr: '', stdout: bundleStdout } as CommandResult;
    }
    if (spec.args[0]?.endsWith('evals/reader/index.ts')) {
      readerCalls.push([...spec.args]);
      return { code: options.readerCode ?? 0, stderr: readerStderr, stdout: '' } as CommandResult;
    }
    return { code: 0, stderr: '', stdout: measureStdout } as CommandResult;
  });
  const base: GateDependencies = {
    agentsRoot: TOOLS_ROOT,
    awaitHostReady: async () => options.hostFails !== true,
    executor,
    freeMemory: () => options.freeBytes ?? 64 * 1024 ** 3,
    instanceEstimateBytes: async () => INSTANCE,
    listDirectory: async () => [],
    makeTempDir: async () => {
      makeTempCalls += 1;
      tempDirs.push(work);
      return work;
    },
    now: () => new Date('2026-12-13T00:00:00Z'),
    readText: async (file: string) => files.get(file),
    sha256: (text: string) => `h(${text})`,
    toolsRoot: TOOLS_ROOT,
    write: (message: string) => {
      writes.push(message);
    },
    writeText: async (file: string, content: string) => {
      files.set(file, content);
    },
  };
  return {
    deps: options.noSpawnHost === true ? base : { ...base, spawnHost: spawn },
    host,
    makeTempCalls: () => makeTempCalls,
    readerCalls: () => readerCalls,
    socketPath: hostSocketPathFor(work),
    spawnSpecs: () => spawnSpecs,
    writes: () => writes,
  };
};

describe('measureRouting host wiring', () => {
  test('spawns one host per run and passes its socket to every client', async () => {
    const { measureRouting } = await import('../../../../scripts/evals/gate/routing.js');
    const harness = harnessFor({});

    const measured = await measureRouting([...SKILLS], harness.deps, {});

    expect(measured).toHaveLength(4);
    expect(harness.spawnSpecs()).toEqual([
      {
        args: [
          HOST_SCRIPT,
          '--socket',
          harness.socketPath,
          '--instances',
          '4',
          '--capacity',
          String(MAX_CONTEXT_TOKENS),
        ],
        command: 'bun',
      },
    ]);
    expect(harness.readerCalls()).toHaveLength(4);
    for (const args of harness.readerCalls()) {
      expect(args[args.indexOf('--host') + 1]).toBe(harness.socketPath);
    }
    expect(harness.host.kill).toHaveBeenCalledTimes(1);
    expect(harness.host.stdin.end).toHaveBeenCalledTimes(1);
    expect(harness.writes()).toHaveLength(1);
    expect(harness.writes()[0]).toContain('instances 4 of client batch 4');
  });

  test('batches the clients at the probed client batch and keeps one host', async () => {
    const { measureRouting } = await import('../../../../scripts/evals/gate/routing.js');
    const harness = harnessFor({ freeBytes: 2 * INSTANCE });

    const measured = await measureRouting([...SKILLS], harness.deps, {});

    expect(measured).toHaveLength(4);
    expect(harness.spawnSpecs()).toHaveLength(1);
    expect(harness.writes()[0]).toContain('instances 1 of client batch 2');
    expect(harness.readerCalls().every((args) => args.includes(harness.socketPath))).toBe(true);
  });

  test('falls back to the embedded per-process mode when the host never becomes ready', async () => {
    const { measureRouting } = await import('../../../../scripts/evals/gate/routing.js');
    const harness = harnessFor({ hostFails: true });

    const measured = await measureRouting([...SKILLS], harness.deps, {});

    expect(measured).toHaveLength(4);
    expect(harness.readerCalls().some((args) => args.includes('--host'))).toBe(false);
    expect(harness.host.kill).toHaveBeenCalledTimes(1);
    expect(harness.writes()).toHaveLength(1);
  });

  test('falls back when the spawn itself throws and never leaks a host', async () => {
    const { measureRouting } = await import('../../../../scripts/evals/gate/routing.js');
    const harness = harnessFor({ spawnThrows: true });

    const measured = await measureRouting([...SKILLS], harness.deps, {});

    expect(measured).toHaveLength(4);
    expect(harness.readerCalls().some((args) => args.includes('--host'))).toBe(false);
    expect(harness.host.kill).toHaveBeenCalledTimes(0);
  });

  test('keeps the embedded mode and opens no run directory without a host spawner', async () => {
    const { measureRouting } = await import('../../../../scripts/evals/gate/routing.js');
    const harness = harnessFor({ noSpawnHost: true });

    const measured = await measureRouting([...SKILLS], harness.deps, {});

    expect(measured).toHaveLength(4);
    expect(harness.readerCalls().some((args) => args.includes('--host'))).toBe(false);
    expect(harness.spawnSpecs()).toEqual([]);
    // One work directory per skill and no extra one for a host socket.
    expect(harness.makeTempCalls()).toBe(4);
    expect(harness.writes()[0]).toContain('instances 4 of client batch 4');
  });

  test('tears the host down and surfaces the error when a client fails', async () => {
    const { measureRouting } = await import('../../../../scripts/evals/gate/routing.js');
    const harness = harnessFor({ readerCode: 1 });

    expect(measureRouting([...SKILLS], harness.deps, {})).rejects.toThrow(
      'objective reader exited 1',
    );
    expect(harness.host.kill).toHaveBeenCalledTimes(1);
    expect(harness.host.stdin.end).toHaveBeenCalledTimes(1);
  });
});

// The record route defaults to the record ledger lock, so one finalize over a real temp
// directory proves the default writes the receipt and appends the row.
test('default finalize writes the receipt and appends the ledger row', async () => {
  const work = await mkdtemp(join(tmpdir(), 'routing-finalize-'));
  const room = join(work, 'corpus', 'skills', '_catalog');
  await mkdir(room, { recursive: true });
  const ledgerPath = join(room, 'ledger.jsonl');
  const receiptPath = join(room, 'receipts', 'activation.json');
  await mkdir(dirname(receiptPath), { recursive: true });
  const row = { runId: 'activation-20261214180000000-1', schema: 1 };

  await defaultCatalogFinalize({
    ledgerPath,
    lockPath: `${ledgerPath}.activation.lock`,
    receiptPath,
    receiptText: 'receipt payload',
    row,
  });

  expect(await Bun.file(receiptPath).text()).toBe('receipt payload');
  expect((await Bun.file(ledgerPath).text()).trimEnd()).toBe(JSON.stringify(row));
  expect(await Bun.file(`${ledgerPath}.activation.lock`).exists()).toBe(false);
  await rm(work, { force: true, recursive: true });
});

// The record route builds its own finalize when the deps inject none, so a caller that runs a
// central record without the harness seam exercises the default branch.
test('the default finalize is built when no seam is injected', async () => {
  const harness = harnessFor({});
  delete (harness.deps as { catalogFinalize?: unknown }).catalogFinalize;
  const measure = (await import('../../../../scripts/evals/gate/routing.js')).measureRouting;

  expect(measure([...SKILLS], harness.deps, {})).resolves.toHaveLength(4);
});
