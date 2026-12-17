import { describe, expect, mock, test } from 'bun:test';
import type { HostDispatch } from '../../../scripts/evals/gate/host-dispatch.js';
import { type LaneDependencies, runReaderLane } from '../../../scripts/evals/lane.js';

const dependenciesFor = (dispatched: { hostFailed: boolean; ran?: boolean }, exitCode = 0) => {
  const runPromptfoo = mock(async (_configPath: string) => ({
    exitCode,
    resultsPath: '/run/results.json',
  }));
  const seen: HostDispatch<unknown>[] = [];
  const dispatch: LaneDependencies['dispatch'] = async (request) => {
    seen.push(request as HostDispatch<unknown>);
    if (dispatched.hostFailed) {
      return { hostFailed: true, value: undefined };
    }
    return { hostFailed: false, value: await request.body(request.socketPath) };
  };
  const dependencies: LaneDependencies = {
    capacity: 4096,
    dispatch,
    instances: async () => 2,
    makeTempDir: async () => '/run',
    providerPath: '/tools/provider.ts',
    runPromptfoo,
    runtimeEntry: '/tools/host-connection.ts',
    sizing: { kvPerToken: 20, weightsBytes: 100 },
    spawnHost: () => ({ exited: Promise.resolve(0), kill: () => {}, stdin: null }),
    toolsRoot: '/tools',
  };
  return { dependencies, runPromptfoo, seen };
};
describe('runReaderLane', () => {
  test('builds the config for the host socket, runs promptfoo inside the dispatch, and reports a pass', async () => {
    const { dependencies, runPromptfoo, seen } = dependenciesFor({ hostFailed: false });
    const build = mock(async () => '/run/config.json');
    const receipt = await runReaderLane({ build }, dependencies);
    expect(build).toHaveBeenCalledWith(
      {
        hostPath: '/run/reader-host.sock',
        instances: 2,
        kvPerToken: 20,
        providerPath: '/tools/provider.ts',
        runtimeEntry: '/tools/host-connection.ts',
        weightsBytes: 100,
      },
      '/run',
    );
    expect(runPromptfoo).toHaveBeenCalledWith('/run/config.json');
    expect(seen[0]).toMatchObject({
      capacity: 4096,
      command: 'bun',
      instances: 2,
      socketPath: '/run/reader-host.sock',
      toolsRoot: '/tools',
    });
    expect(receipt).toEqual({
      configPath: '/run/config.json',
      exitCode: 0,
      instances: 2,
      outcome: 'passed',
      resultsPath: '/run/results.json',
    });
  });
  test('reports a failed outcome for a nonzero promptfoo exit', async () => {
    const { dependencies } = dependenciesFor({ hostFailed: false }, 100);
    const receipt = await runReaderLane({ build: async () => '/run/config.json' }, dependencies);
    expect(receipt.outcome).toBe('failed');
    expect(receipt.exitCode).toBe(100);
  });
  test('throws and never runs promptfoo when the host does not start', async () => {
    const { dependencies, runPromptfoo } = dependenciesFor({ hostFailed: true });
    expect(runReaderLane({ build: async () => '/run/config.json' }, dependencies)).rejects.toThrow(
      'The reader host did not start',
    );
    expect(runPromptfoo).not.toHaveBeenCalled();
  });
});
