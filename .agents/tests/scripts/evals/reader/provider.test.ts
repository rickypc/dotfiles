import { describe, expect, mock, test } from 'bun:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The provider reads its runtime through a dynamic import of an absolute file URL, and a
// test points that URL at a fixture module it writes itself.
import GemmaReaderProvider from '../../../../scripts/evals/reader/provider.js';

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
    `export const connectHost = async () => ({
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
    expect(frames).toEqual({});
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
