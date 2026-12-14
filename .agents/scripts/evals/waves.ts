/**
 * scripts/evals/waves.ts - the engine's own resource-computed wave scheduler.
 *
 * The caller hands only the number of runs it needs. The engine samples the available resources,
 * applies the owner-approved quarter-of-free-memory budget to one reader instance's measured
 * estimate, and splits the runs into waves of that many concurrent runs: three at a time when three
 * instances fit, two at a time when two fit, and the remainder last, so ten runs at three instances
 * run 3, 3, 3, 1 and ten runs at two instances run 2, 2, 2, 2, 2. Batching inside a measured
 * resource budget is the mechanism that keeps a many-run request inside the machine; a longer
 * wall-clock timeout is not, and a caller never has to compute the split.
 */

import { planConcurrency } from './gate/concurrency.js';

/** The two figures the engine samples before it splits a request. */
export interface ResourceSample {
  readonly freeBytes: number;
  readonly instanceEstimateBytes: number;
}

/** The injected boundaries, so a test never samples the machine or runs a reader. */
export interface WaveDependencies {
  readonly runRun: (index: number) => Promise<unknown>;
  readonly sample: () => Promise<ResourceSample>;
}

/** One wave of one run request: the first run index and how many runs the wave carries. */
export interface WavePlan {
  readonly index: number;
  readonly size: number;
}

/** Splits one run count into waves of the given size; the last wave carries the remainder. */
export const planWaves = (totalRuns: number, size: number): readonly WavePlan[] => {
  if (!Number.isInteger(totalRuns) || totalRuns < 1) {
    throw new Error('The run count must be a positive integer.');
  }
  if (!Number.isInteger(size) || size < 1) {
    throw new Error('The wave size must be a positive integer.');
  }
  const waves: WavePlan[] = [];
  for (let index = 0; index < totalRuns; index += size) {
    waves.push({ index, size: Math.min(size, totalRuns - index) });
  }
  return waves;
};

/** The wave size the measured resources allow, with the engine's own budget applied. */
export const waveSizeFor = (sample: ResourceSample): number => planConcurrency(sample).instances;

/** Runs every wave in order, the runs inside one wave concurrently, and returns them in order. */
export const runWaves = async (
  totalRuns: number,
  dependencies: WaveDependencies,
): Promise<readonly unknown[]> => {
  const size = waveSizeFor(await dependencies.sample());
  const results: unknown[] = [];
  for (const wave of planWaves(totalRuns, size)) {
    const waveResults = await Promise.all(
      Array.from({ length: wave.size }, (_, offset) => dependencies.runRun(wave.index + offset)),
    );
    results.push(...waveResults);
  }
  return results;
};
