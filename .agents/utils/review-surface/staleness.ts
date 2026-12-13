/**
 * review-surface/staleness.ts - Staleness sweep, the shared guard behind "a rule change
 * invalidates every artifact".
 *
 * Given a generator and the artifacts it produced, this sweep reports every artifact whose paired
 * payload predates the generator's last edit - the state in which a reviewer would be shown text
 * that no longer matches the artifact. Artifacts with no payload at all are reported the same
 * way, because an unpaired artifact cannot be displayed honestly either.
 *
 * This module is a shared production boundary: the `triage-for-human` skill and the
 * `mandatory-task-log` skill both consume it, so neither forks it.
 */

import { stat } from 'node:fs/promises';
import { payloadPathFor } from './pairing.js';

/** One artifact's verdict, with the timestamps the verdict was read from. */
export interface StalenessEntry {
  readonly artifact: string;
  readonly generatorMtimeMs: number;
  readonly payloadMtimeMs: number | null;
  readonly reason: StalenessReason;
}

/** Why one artifact failed the sweep. */
export type StalenessReason = 'fresh' | 'generator-newer' | 'missing-payload';

/** The full sweep: fresh and stale partitions plus the per-artifact evidence. */
export interface StalenessReport {
  readonly entries: readonly StalenessEntry[];
  readonly fresh: readonly string[];
  readonly generators: readonly string[];
  readonly stale: readonly string[];
}

/** Newest modification time across the generator files, or null when none exist. */
const generatorMtimeOf = async (generators: readonly string[]): Promise<number | null> => {
  const times = await Promise.all(
    generators.map(async (generator) => {
      try {
        return (await stat(generator)).mtimeMs;
      } catch {
        return null;
      }
    }),
  );
  const present = times.filter((time): time is number => time !== null);
  return present.length > 0 ? Math.max(...present) : null;
};

/**
 * Sweeps artifacts against their generator. A generator that cannot be read makes the sweep
 * unverifiable rather than fresh: every artifact is reported stale with the reason it earned.
 */
export const sweepStaleness = async (input: {
  readonly artifacts: readonly string[];
  readonly generators: readonly string[];
}): Promise<StalenessReport> => {
  const generators = [...input.generators];
  const generatorMtimeMs = await generatorMtimeOf(generators);
  const entries = await Promise.all(
    input.artifacts.map(async (artifact): Promise<StalenessEntry> => {
      if (generatorMtimeMs === null) {
        return {
          artifact,
          generatorMtimeMs: Number.NaN,
          payloadMtimeMs: null,
          reason: 'generator-newer',
        };
      }
      try {
        const payloadMtimeMs = (await stat(payloadPathFor(artifact))).mtimeMs;
        return payloadMtimeMs < generatorMtimeMs
          ? { artifact, generatorMtimeMs, payloadMtimeMs, reason: 'generator-newer' }
          : { artifact, generatorMtimeMs, payloadMtimeMs, reason: 'fresh' };
      } catch {
        return { artifact, generatorMtimeMs, payloadMtimeMs: null, reason: 'missing-payload' };
      }
    }),
  );
  return {
    entries,
    fresh: entries.filter(({ reason }) => reason === 'fresh').map(({ artifact }) => artifact),
    generators,
    stale: entries.filter(({ reason }) => reason !== 'fresh').map(({ artifact }) => artifact),
  };
};
