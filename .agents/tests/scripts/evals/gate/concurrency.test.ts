import { describe, expect, test } from 'bun:test';
import {
  concurrencyOverrides,
  concurrencyProbeLine,
  hostCommandArguments,
  planConcurrency,
} from '../../../../scripts/evals/gate/concurrency.js';

// One Gemma instance: 2.5 GiB of weights plus the KV allocation at 8192 tokens.
const INSTANCE = 2.5 * 1024 ** 3;
const MIB = 1024 ** 2;

describe('planConcurrency', () => {
  test('spends a quarter of the free memory on instances and never caps by hand', () => {
    // 64 GiB free spends 16 GiB, which affords 6 instances at that estimate; the clamp holds 4.
    expect(planConcurrency({ freeBytes: 64 * 1024 ** 3, instanceEstimateBytes: INSTANCE })).toEqual(
      {
        clientBatch: 4,
        instances: 4,
      },
    );
  });

  test('floors the affordable count and adds no more than one client per instance', () => {
    // The buffer applies first: 30 GiB free spends 7.5 GiB, 7.5 / 2.5 = 3 -> 3 instances.
    expect(planConcurrency({ freeBytes: 30 * 1024 ** 3, instanceEstimateBytes: INSTANCE })).toEqual(
      {
        clientBatch: 4,
        instances: 3,
      },
    );
    // 20 GiB free spends 5 GiB, 5 / 2.5 = 2 -> 2 instances, batch 3.
    expect(planConcurrency({ freeBytes: 20 * 1024 ** 3, instanceEstimateBytes: INSTANCE })).toEqual(
      {
        clientBatch: 3,
        instances: 2,
      },
    );
  });

  test('keeps one instance when the free memory cannot afford a second', () => {
    expect(planConcurrency({ freeBytes: 2 * INSTANCE, instanceEstimateBytes: INSTANCE })).toEqual({
      clientBatch: 2,
      instances: 1,
    });
    expect(planConcurrency({ freeBytes: 0, instanceEstimateBytes: INSTANCE })).toEqual({
      clientBatch: 2,
      instances: 1,
    });
  });

  test('never reports a batch below two even when the instance floor holds', () => {
    const plan = planConcurrency({ freeBytes: 4 * MIB, instanceEstimateBytes: 8 * MIB });
    expect(plan.instances).toBe(1);
    expect(plan.clientBatch).toBe(2);
  });

  test.each([
    ['a negative free figure', -1],
    ['a fractional free figure', 1.5],
  ])('rejects %s', (_name, freeBytes) => {
    expect(() => planConcurrency({ freeBytes, instanceEstimateBytes: INSTANCE })).toThrow(
      'free memory',
    );
  });

  test('rejects a non-positive instance estimate', () => {
    expect(() => planConcurrency({ freeBytes: 8 * 1024 ** 3, instanceEstimateBytes: 0 })).toThrow(
      'instance memory estimate',
    );
  });
});

describe('concurrencyOverrides', () => {
  test('reads both override flags', () => {
    expect(concurrencyOverrides(['--instances', '2', '--client-batch', '3'])).toEqual({
      clientBatch: 3,
      instances: 2,
    });
  });

  test('returns no override when neither flag is present', () => {
    expect(concurrencyOverrides(['record', 'descriptions'])).toEqual({});
  });

  test.each([
    ['a zero instance count', ['--instances', '0']],
    ['a non-integer count', ['--instances', 'two']],
    ['a zero batch', ['--client-batch', '0']],
    ['a duplicated flag', ['--instances', '2', '--instances', '3']],
    ['a flag without a value', ['--instances']],
  ])('rejects %s', (_name, args) => {
    expect(() => concurrencyOverrides(args)).toThrow(/instances|client-batch/);
  });

  test('applies the overrides over the probe result', () => {
    const probe = planConcurrency({ freeBytes: 64 * 1024 ** 3, instanceEstimateBytes: INSTANCE });
    const overrides = concurrencyOverrides(['--instances', '1', '--client-batch', '2']);
    const instances = overrides.instances ?? probe.instances;
    const clientBatch = overrides.clientBatch ?? probe.clientBatch;
    expect(instances).toBe(1);
    expect(clientBatch).toBe(2);
  });
});

describe('concurrencyProbeLine', () => {
  test('reports one line with the sampled figures and the clamps', () => {
    const line = concurrencyProbeLine({
      freeBytes: 8 * 1024 ** 3,
      instanceEstimateBytes: INSTANCE,
      plan: { clientBatch: 4, instances: 3 },
      source: 'probe',
    });
    expect(line).toContain('reader host instances 3');
    expect(line).toContain('client batch 4');
    expect(line).toContain('free 8192.0 MiB');
    expect(line).toContain('instance estimate 2560.0 MiB');
  });

  test('names the override source when a flag supplied the numbers', () => {
    const line = concurrencyProbeLine({
      freeBytes: 8 * 1024 ** 3,
      instanceEstimateBytes: INSTANCE,
      plan: { clientBatch: 2, instances: 1 },
      source: 'flags',
    });
    expect(line).toContain('source flags');
  });
});

describe('hostCommandArguments', () => {
  test('builds the host argv from the plan and the run socket path', () => {
    expect(
      hostCommandArguments({
        capacity: 8192,
        instances: 3,
        socketPath: '/tmp/run-abc/host.sock',
        toolsRoot: '/agents',
      }),
    ).toEqual([
      '/agents/scripts/evals/reader/host.ts',
      '--socket',
      '/tmp/run-abc/host.sock',
      '--instances',
      '3',
      '--capacity',
      '8192',
    ]);
  });
});
