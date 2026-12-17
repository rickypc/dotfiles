import { describe, expect, test } from 'bun:test';
import {
  hostCommandArguments,
  planConcurrency,
} from '../../../../scripts/evals/gate/concurrency.js';

// One Gemma instance: 2.5 GiB of weights plus the KV allocation at 8192 tokens.
const INSTANCE = 2.5 * 1024 ** 3;
const MIB = 1024 ** 2;

describe('planConcurrency', () => {
  test('spends three quarters of the free memory on instances and never caps by hand', () => {
    // 64 GiB free spends 48 GiB, which affords 19 instances at that estimate; the clamp holds 4.
    expect(planConcurrency({ freeBytes: 64 * 1024 ** 3, instanceEstimateBytes: INSTANCE })).toEqual(
      {
        clientBatch: 4,
        instances: 4,
      },
    );
  });

  test('floors the affordable count and adds no more than one client per instance', () => {
    // The buffer applies first: 12 GiB free spends 9 GiB, 9 / 2.5 = 3 -> 3 instances.
    expect(planConcurrency({ freeBytes: 12 * 1024 ** 3, instanceEstimateBytes: INSTANCE })).toEqual(
      {
        clientBatch: 4,
        instances: 3,
      },
    );
    // 8 GiB free spends 6 GiB, 6 / 2.5 = 2 -> 2 instances, batch 3.
    expect(planConcurrency({ freeBytes: 8 * 1024 ** 3, instanceEstimateBytes: INSTANCE })).toEqual({
      clientBatch: 3,
      instances: 2,
    });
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
