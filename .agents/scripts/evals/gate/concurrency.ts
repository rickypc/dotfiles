import path from 'node:path';

export interface ConcurrencyOverrides {
  readonly clientBatch?: number;
  readonly instances?: number;
}

export interface ConcurrencyPlan {
  readonly clientBatch: number;
  readonly instances: number;
}

// The measured resource budget: os.freemem() already reports only the free figure, and a run spends
// a quarter of it on reader instances so a large KV allocation or another process cannot push the
// machine past the comfortable zone. One instance costs its weights plus its KV cache.
const INSTANCE_BUDGET_FRACTION = 0.25;
const INSTANCE_FLOOR = 1;
const INSTANCE_CEILING = 4;
const BATCH_FLOOR = 2;
const BATCH_CEILING = 4;

const clamp = (value: number, floor: number, ceiling: number): number =>
  Math.min(ceiling, Math.max(floor, value));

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

const positiveInteger = (value: string | undefined): number | undefined => {
  const parsed = Number(value);
  return value !== undefined && Number.isInteger(parsed) && parsed >= 1 ? parsed : undefined;
};

const OVERRIDE_FLAGS = ['--instances', '--client-batch'] as const;

// One flag, at most once, carrying a positive integer; anything else is a usage error.
const flagValue = (args: readonly string[], flag: string): string | undefined => {
  const positions = args.flatMap((argument, index) => (argument === flag ? [index] : []));
  if (positions.length === 0) {
    return undefined;
  }
  if (positions.length > 1) {
    throw new Error(`${flag} may be given once.`);
  }
  const value = args[(positions[0] as number) + 1];
  if (value === undefined || positiveInteger(value) === undefined) {
    throw new Error(`${flag} needs a positive integer.`);
  }
  return value;
};

// Explicit flags win over the probe; anything that is not a positive integer is a usage error.
export const concurrencyOverrides = (args: readonly string[]): ConcurrencyOverrides => {
  const instances = flagValue(args, OVERRIDE_FLAGS[0]);
  const clientBatch = flagValue(args, OVERRIDE_FLAGS[1]);
  return {
    ...(clientBatch === undefined ? {} : { clientBatch: positiveInteger(clientBatch) }),
    ...(instances === undefined ? {} : { instances: positiveInteger(instances) }),
  };
};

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

export const mibOf = (bytes: number): string => (bytes / 1024 ** 2).toFixed(1);

// One stderr line per record run records the sampled figures, so a wall-time surprise is explainable.
export const concurrencyProbeLine = (input: {
  readonly freeBytes: number;
  readonly instanceEstimateBytes: number;
  readonly plan: ConcurrencyPlan;
  readonly source: 'flags' | 'probe';
}): string =>
  `reader host instances ${input.plan.instances} of client batch ${input.plan.clientBatch} `
  + `from source ${input.source}; free ${mibOf(input.freeBytes)} MiB, `
  + `instance estimate ${mibOf(input.instanceEstimateBytes)} MiB`;
