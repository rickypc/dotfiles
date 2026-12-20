import { describe, expect, test } from 'bun:test';
import {
  hostCommandArguments,
  planConcurrency,
} from '../../../../scripts/evals/gate/concurrency.js';

// One Gemma instance: 2.5 GiB of weights plus the KV allocation at 8192 tokens.
const INSTANCE = 2.5 * 1024 ** 3;
const MIB = 1024 ** 2;
describe('planConcurrency', () => {
  test('starts one instance however much memory is free, because more cost memory and time', () => {
    for (const freeBytes of [0, 2 * INSTANCE, 8 * 1024 ** 3, 12 * 1024 ** 3, 64 * 1024 ** 3]) {
      expect(planConcurrency({ freeBytes, instanceEstimateBytes: INSTANCE })).toEqual({
        clientBatch: 2,
        instances: 1,
      });
    }
  });
  test('keeps one instance when the instance does not fit the budget', () => {
    expect(planConcurrency({ freeBytes: 4 * MIB, instanceEstimateBytes: 8 * MIB })).toEqual({
      clientBatch: 2,
      instances: 1,
    });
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
