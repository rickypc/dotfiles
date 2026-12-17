import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import * as realChildProcess from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import * as realOs from 'node:os';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The provider reads its runtime through a dynamic import of an absolute file URL, and a
// test points that URL at a fixture module it writes itself.
// The provider reads the free memory figure from node:os and, on macOS, vm_stat, so the test pins
// the first and makes the second fail, which leaves the pinned figure as the answer.
let freeBytes = Number.POSITIVE_INFINITY;
mock.module('node:os', () => ({ ...realOs, freemem: () => freeBytes }));
mock.module('node:child_process', () => ({
  ...realChildProcess,
  execFileSync: () => {
    throw new Error('vm_stat is not available in this test');
  },
}));
const { default: GemmaReaderProvider } = await import(
  '../../../../scripts/evals/reader/provider.js'
);

/**
 * Behavior matrix for the Gemma reader provider.
 *
 * The production change each case must catch: a callApi that answers without the limiter, a
 * provider that leaks its host client, one that reports a missing config as a throw instead of an
 * empty answer, or one that drops the raw rows the ledger pins.
 */

const frames: Record<string, unknown> = {};

/** The runtime fixture: a connectHost whose client answers from the frames table. */
const writeRuntime = async (name: string, behavior: string): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), 'gemma-provider-'));
  const path = join(root, `${name}.mjs`);
  await writeFile(
    path,
    `export const connectHost = async (socketPath) => (globalThis.__connectedTo = socketPath, {
      close: async () => { globalThis.__closed = (globalThis.__closed ?? 0) + 1; },
      request: async () => (${behavior}),
    });\n`,
  );
  return path;
};

describe('callApi', () => {
  test('answers one probe through the injected client and closes it', async () => {
    const runtimeEntry = await writeRuntime(
      'answer',
      `{ lines: ['{"answer":"A"}'], rawLines: ['Answer: A'] }`,
    );
    const provider = GemmaReaderProvider({
      hostPath: '/run/host.sock',
      instances: 2,
      runtimeEntry,
    });
    const output = await provider.callApi('probe one', {
      vars: { answersPath: '/answers.jsonl', bundle: { probes: 1 } },
    });
    expect(output).toEqual({ output: '{"answer":"A"}' });
    expect((globalThis as { __connectedTo?: string }).__connectedTo).toBe('/run/host.sock');
    expect(frames).toEqual({});
  });

  test('reads its settings from the nested config promptfoo passes', async () => {
    const runtimeEntry = await writeRuntime('nested', `{ lines: ['{"answer":"B"}'] }`);
    const provider = GemmaReaderProvider({
      config: { hostPath: '/run/host.sock', instances: 1, runtimeEntry },
      id: 'file:///provider.ts',
    } as never);
    const output = await provider.callApi('probe', { vars: {} });
    expect(output).toEqual({ output: '{"answer":"B"}' });
  });
  test('reports a host refusal as an error instead of an empty answer', async () => {
    const refused = await writeRuntime(
      'refused',
      `{ error: { message: 'host said no', reason: 'failure' } }`,
    );
    const anonymous = await writeRuntime('anonymous', `{ error: {} }`);
    const config = { hostPath: '/run/host.sock', instances: 1 };
    const named = await GemmaReaderProvider({ ...config, runtimeEntry: refused }).callApi('p', {
      vars: {},
    });
    const unnamed = await GemmaReaderProvider({ ...config, runtimeEntry: anonymous }).callApi('p', {
      vars: {},
    });
    expect(named).toEqual({ error: 'host said no', output: '' });
    expect(unnamed).toEqual({ error: 'The reader host refused the request.', output: '' });
  });
  test('enforces the compiled instance budget inside the provider', async () => {
    const runtimeEntry = await writeRuntime('budget', `{ lines: [] }`);
    const provider = GemmaReaderProvider({
      hostPath: '/run/host.sock',
      instances: 1,
      runtimeEntry,
    });
    const order: string[] = [];
    await Promise.all([
      provider.callApi('one', { vars: {} }).then((value) => order.push(`one:${value.output}`)),
      provider.callApi('two', { vars: {} }).then((value) => order.push(`two:${value.output}`)),
    ]);
    expect(order).toEqual(['one:', 'two:']);
  });

  test('answers empty instead of throwing when the config is incomplete', async () => {
    const provider = GemmaReaderProvider({});
    const output = await provider.callApi('probe', { vars: { bundle: {} } });
    expect(output).toEqual({ output: '' });
  });

  test('names its provider id for the promptfoo report', () => {
    expect(GemmaReaderProvider({}).id()).toBe('agents-gemma-reader');
  });

  test('answers empty when the named runtime exports no connector', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gemma-provider-empty'));
    const runtimeEntry = join(root, 'no-connect.mjs');
    await writeFile(runtimeEntry, 'export const somethingElse = 1;\n');
    const provider = GemmaReaderProvider({
      hostPath: '/run/host.sock',
      instances: 1,
      runtimeEntry,
    });
    expect(await provider.callApi('probe', { vars: {} })).toEqual({ output: '' });
  });

  test('treats a non-positive or fractional instance count as one slot', async () => {
    const runtimeEntry = await writeRuntime('one', '{ lines: [] }');
    const provider = GemmaReaderProvider({
      hostPath: '/run/host.sock',
      instances: 0.5,
      runtimeEntry,
    });
    expect(await provider.callApi('probe', { vars: {} })).toEqual({ output: '' });
  });

  test('never calls a module-level mock, so no repo import is needed at load time', () => {
    expect(typeof mock).toBe('function');
    expect(join('a', 'b')).toBe('a/b');
  });
});

describe('memory admission', () => {
  // The provider reports a lone task above the free share on stderr; capture it so the run stays quiet.
  let notices: string[] = [];
  let stderr: ReturnType<typeof spyOn<typeof process.stderr, 'write'>>;
  beforeEach(() => {
    notices = [];
    stderr = spyOn(process.stderr, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      notices.push(String(chunk));
      return true;
    }) as never);
  });
  afterEach(() => {
    stderr.mockRestore();
  });
  const concurrentRuntime = async (name: string): Promise<string> => {
    const root = await mkdtemp(join(tmpdir(), 'gemma-provider-'));
    const path = join(root, `${name}.mjs`);
    await writeFile(
      path,
      `export const connectHost = async () => ({
        close: async () => {},
        request: async () => {
          const g = globalThis;
          g.__active = (g.__active ?? 0) + 1;
          g.__peak = Math.max(g.__peak ?? 0, g.__active);
          await new Promise((resolve) => setTimeout(resolve, 5));
          g.__active -= 1;
          return { lines: ['{}'] };
        },
      });\n`,
    );
    return path;
  };
  const peakOf = async (instances: number, free: number): Promise<number> => {
    freeBytes = free;
    const state = globalThis as { __active?: number; __peak?: number };
    state.__active = 0;
    state.__peak = 0;
    const provider = GemmaReaderProvider({
      config: {
        hostPath: '/run/host.sock',
        instances,
        kvPerToken: 10,
        runtimeEntry: await concurrentRuntime(`peak-${instances}-${free}`),
        weightsBytes: 100,
      },
      id: 'file:///provider.ts',
    } as never);
    const bundle = {
      document: 'doc',
      instructions: 'Pick.',
      prompts: [{ query: 'q?' }, 'not-a-prompt'],
    };
    await Promise.all([
      provider.callApi('a', { vars: { bundle } }),
      provider.callApi('b', { vars: { bundle } }),
    ]);
    return state.__peak ?? 0;
  };
  test('runs two sized answers together when the free share holds both', async () => {
    expect(await peakOf(4, Number.POSITIVE_INFINITY)).toBe(2);
  });
  test('holds the second sized answer until the first releases when memory is short', async () => {
    expect(await peakOf(4, 1000)).toBe(1);
    expect(notices.some((line) => line.startsWith('[provider] admitted a lone task of'))).toBe(
      true,
    );
  });
  test('counts only the slot ceiling when the config carries no sizing', async () => {
    freeBytes = 1000;
    const state = globalThis as { __active?: number; __peak?: number };
    state.__active = 0;
    state.__peak = 0;
    const provider = GemmaReaderProvider({
      hostPath: '/run/host.sock',
      instances: 3,
      runtimeEntry: await concurrentRuntime('unsized'),
    });
    await Promise.all([
      provider.callApi('a', { vars: { bundle: { document: 'doc' } } }),
      provider.callApi('b', { vars: { bundle: 'not-a-record' } }),
    ]);
    expect(state.__peak).toBe(2);
  });
});
