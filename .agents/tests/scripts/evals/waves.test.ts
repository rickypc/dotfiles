import { describe, expect, mock, test } from 'bun:test';
import { planWaves, runWaves, waveSizeFor } from '../../../scripts/evals/waves.js';

/**
 * Behavior matrix for the wave scheduler.
 *
 * The production change each case must catch: a scheduler that asks the caller for the batch size,
 * one that starts a later wave before an earlier one finishes, one that drops or reorders a run, or
 * one that lets a non-integer count through.
 */

describe('planWaves', () => {
  test('splits the run count into waves of the given size with the remainder last', () => {
    expect(planWaves(10, 3)).toEqual([
      { index: 0, size: 3 },
      { index: 3, size: 3 },
      { index: 6, size: 3 },
      { index: 9, size: 1 },
    ]);
    expect(planWaves(10, 2)).toEqual([
      { index: 0, size: 2 },
      { index: 2, size: 2 },
      { index: 4, size: 2 },
      { index: 6, size: 2 },
      { index: 8, size: 2 },
    ]);
  });

  test('carries a run count under the size as one full wave', () => {
    expect(planWaves(1, 4)).toEqual([{ index: 0, size: 1 }]);
    expect(planWaves(4, 4)).toEqual([{ index: 0, size: 4 }]);
  });

  test('refuses a count or a size that is not a positive integer', () => {
    expect(() => planWaves(0, 3)).toThrow('The run count must be a positive integer.');
    expect(() => planWaves(2.5, 3)).toThrow('The run count must be a positive integer.');
    expect(() => planWaves(10, 0)).toThrow('The wave size must be a positive integer.');
    expect(() => planWaves(10, -1)).toThrow('The wave size must be a positive integer.');
  });
});

describe('waveSizeFor', () => {
  test('applies the measured instance budget to the sampled resources', () => {
    expect(waveSizeFor({ freeBytes: 8 * 1024 ** 3, instanceEstimateBytes: 1024 ** 3 })).toBe(2);
    expect(waveSizeFor({ freeBytes: 16 * 1024 ** 3, instanceEstimateBytes: 2 * 1024 ** 3 })).toBe(
      2,
    );
    expect(waveSizeFor({ freeBytes: 1024 ** 3, instanceEstimateBytes: 1024 ** 3 })).toBe(1);
  });

  test('refuses a sample that is not a byte figure', () => {
    expect(() => waveSizeFor({ freeBytes: -1, instanceEstimateBytes: 1024 ** 3 })).toThrow(
      'The free memory figure must be a non-negative integer byte count.',
    );
    expect(() => waveSizeFor({ freeBytes: 1024, instanceEstimateBytes: 0 })).toThrow(
      'The instance memory estimate must be a positive integer byte count.',
    );
  });
});

describe('runWaves', () => {
  test('runs every wave in order and every run inside a wave concurrently', async () => {
    const events: string[] = [];
    const runRun = mock(async (index: number): Promise<number> => {
      events.push(`start-${index}`);
      await Bun.sleep(5);
      events.push(`end-${index}`);
      return index;
    });
    const sample = mock(async () => ({
      freeBytes: 8 * 1024 ** 3,
      instanceEstimateBytes: 1024 ** 3,
    }));

    const results = await runWaves(10, { runRun, sample });

    expect(results).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(sample).toHaveBeenCalledTimes(1);
    expect(runRun).toHaveBeenCalledTimes(10);
    // Two runs per wave: every start pairs with its end before the next wave starts.
    expect(events.slice(0, 4)).toEqual(['start-0', 'start-1', 'end-0', 'end-1']);
    expect(events.slice(4, 8)).toEqual(['start-2', 'start-3', 'end-2', 'end-3']);
    expect(events).toHaveLength(20);
  });

  test('samples once and never starts a later wave before an earlier one ends', async () => {
    const running = new Set<number>();
    let maxConcurrent = 0;
    const runRun = async (index: number): Promise<number> => {
      running.add(index);
      maxConcurrent = Math.max(maxConcurrent, running.size);
      await Bun.sleep(2);
      running.delete(index);
      return index;
    };

    await runWaves(5, {
      runRun,
      sample: async () => ({ freeBytes: 4 * 1024 ** 3, instanceEstimateBytes: 1024 ** 3 }),
    });

    expect(maxConcurrent).toBe(1);
  });
});
