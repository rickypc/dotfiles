import path from 'node:path';
import { MEMORY_TARGET_FRACTION } from './capacity.js';
import { EXIT_CODES, type ReaderDependencies, ReaderError } from './shared.js';

export interface InstanceSizing {
  readonly kvPerToken: number;
  readonly weightsBytes: number;
}

export interface MemoryPlan {
  readonly ceiling: number;
  readonly estimate: number;
  readonly target: number;
  readonly withinCeiling: boolean;
  readonly withinTarget: boolean;
}

interface TextConfig {
  readonly global_head_dim?: unknown;
  readonly head_dim?: unknown;
  readonly layer_types?: unknown;
  readonly num_hidden_layers?: unknown;
  readonly num_key_value_heads?: unknown;
  readonly num_kv_shared_layers?: unknown;
}

// Memory sizing for one resident reader instance. The vendored runtime allocates the whole KV cache
// up front as float32 tensors (K and V, `capacity` rows of `kvOut` per non-shared layer), so the
// instance size is the weight file plus capacity times a per-token cost read from the model config.
export { MEMORY_TARGET_FRACTION };
export const MEMORY_CEILING_FRACTION = 0.35;

const FLOAT32_BYTES = 4;
const KV_TENSORS = 2;
const SLIDING_LAYER = 'sliding_attention';

const GIB = 1024 ** 3;

export const gib = (bytes: number): string => (bytes / GIB).toFixed(1);

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

export const kvBytesPerToken = (config: unknown): number | undefined => {
  const root = config as { readonly text_config?: TextConfig } | null;
  const text = (root?.text_config ?? root) as TextConfig | null;
  const layerTypes = text?.layer_types;
  if (
    !Array.isArray(layerTypes)
    || !isCount(text?.num_hidden_layers)
    || !isCount(text?.num_kv_shared_layers)
    || !isCount(text?.num_key_value_heads)
    || !isCount(text?.head_dim)
    || !isCount(text?.global_head_dim)
  ) {
    return undefined;
  }
  const own = layerTypes.slice(0, text.num_hidden_layers - text.num_kv_shared_layers);
  const width = own.reduce<number>(
    (sum, type) =>
      sum
      + (text.num_key_value_heads as number)
        * ((type === SLIDING_LAYER ? text.head_dim : text.global_head_dim) as number),
    0,
  );
  return KV_TENSORS * FLOAT32_BYTES * width;
};

export const instanceSizing = async (
  deps: ReaderDependencies,
  snapshotDir: string,
): Promise<InstanceSizing> => {
  const weights = await deps.openLocalFile(path.join(snapshotDir, 'model.safetensors'));
  let config: unknown;
  try {
    config = JSON.parse(await deps.readText(path.join(snapshotDir, 'config.json')));
  } catch {
    config = undefined;
  }
  const kvPerToken = kvBytesPerToken(config);
  if (weights === undefined || kvPerToken === undefined) {
    throw new ReaderError(
      'The model weights or config are missing, so the instance memory cannot be estimated.',
      EXIT_CODES.failure,
    );
  }
  return { kvPerToken, weightsBytes: weights.size };
};

export const memoryPlan = (input: {
  readonly capacity: number;
  readonly kvPerToken: number;
  readonly freeBytes: number;
  readonly weightsBytes: number;
}): MemoryPlan => {
  const estimate = input.weightsBytes + input.capacity * input.kvPerToken;
  const ceiling = Math.floor(input.freeBytes * MEMORY_CEILING_FRACTION);
  const target = Math.floor(input.freeBytes * MEMORY_TARGET_FRACTION);
  return {
    ceiling,
    estimate,
    target,
    withinCeiling: estimate <= ceiling,
    withinTarget: estimate <= target,
  };
};

export const planFor = (
  deps: ReaderDependencies,
  sizing: InstanceSizing,
  capacity: number,
): MemoryPlan => memoryPlan({ capacity, freeBytes: deps.freeMemory(), ...sizing });

// Refuse before any weight loads when one instance at this capacity would pass the memory ceiling.
// A host served through the provider limiter passes `enforce: false`: the limiter owns admission, so
// the figures are logged and the instance still loads.
export const checkMemory = async (
  deps: ReaderDependencies,
  snapshotDir: string,
  capacity: number,
  enforce = true,
): Promise<void> => {
  const plan = planFor(deps, await instanceSizing(deps, snapshotDir), capacity);
  const figures = `estimated ${gib(plan.estimate)} GiB (target ${gib(plan.target)}, ceiling ${gib(plan.ceiling)}) at capacity ${capacity}`;
  if (enforce && !plan.withinCeiling) {
    throw new ReaderError(
      `One reader instance would exceed its memory ceiling: ${figures}.`,
      EXIT_CODES.tooLong,
    );
  }
  deps.log(`memory ${figures}${plan.withinTarget ? '' : '; above the target'}`);
};
