import path from 'node:path';

export interface ConcurrencyPlan {
  readonly clientBatch: number;
  readonly instances: number;
}

// The measured resource budget. Three quarters of the available memory is the ceiling for reader
// instances, never the target. One instance is the default and the cap: each instance loads its own
// copy of the model weights (about 2.6 GiB), and on one GPU a measured run of the same work took
// 28 seconds on one instance and 50 seconds on three (7.7 GiB), so extra instances cost memory
// and time. One instance costs its weights plus the KV cache of the largest document the run will
// read, not the model's ceiling.
const INSTANCE_BUDGET_FRACTION = 0.75;
const INSTANCE_FLOOR = 1;
const INSTANCE_CEILING = 1;
const BATCH_FLOOR = 2;
const BATCH_CEILING = 4;

const clamp = (value: number, floor: number, ceiling: number): number =>
  Math.min(ceiling, Math.max(floor, value));

export const hostCommandArguments = (input: {
  readonly capacity: number;
  readonly instances: number;
  readonly socketPath: string;
  readonly toolsRoot: string;
}): readonly string[] => [
  path.join(input.toolsRoot, 'scripts', 'evals', 'reader', 'host.ts'),
  '--socket',
  input.socketPath,
  '--instances',
  String(input.instances),
  '--capacity',
  String(input.capacity),
];

export const planConcurrency = (input: {
  readonly freeBytes: number;
  readonly instanceEstimateBytes: number;
}): ConcurrencyPlan => {
  if (!Number.isInteger(input.freeBytes) || input.freeBytes < 0) {
    throw new Error('The free memory figure must be a non-negative integer byte count.');
  }
  if (!Number.isInteger(input.instanceEstimateBytes) || input.instanceEstimateBytes <= 0) {
    throw new Error('The instance memory estimate must be a positive integer byte count.');
  }
  const instances = clamp(
    Math.floor((input.freeBytes * INSTANCE_BUDGET_FRACTION) / input.instanceEstimateBytes),
    INSTANCE_FLOOR,
    INSTANCE_CEILING,
  );
  return { clientBatch: clamp(instances + 1, BATCH_FLOOR, BATCH_CEILING), instances };
};
