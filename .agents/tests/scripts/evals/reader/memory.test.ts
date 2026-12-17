import { describe, expect, test } from 'bun:test';
import type { ReaderDependencies } from '../../../../scripts/evals/reader/index.js';
import {
  checkMemory,
  kvBytesPerToken,
  MEMORY_CEILING_FRACTION,
  MEMORY_TARGET_FRACTION,
  memoryPlan,
} from '../../../../scripts/evals/reader/memory.js';

const SLIDING = 'sliding_attention';
const FULL = 'full_attention';

const textConfig = {
  global_head_dim: 512,
  head_dim: 256,
  layer_types: [SLIDING, SLIDING, FULL, SLIDING, FULL, SLIDING],
  num_hidden_layers: 6,
  num_key_value_heads: 1,
  num_kv_shared_layers: 2,
};

describe('KV bytes per token', () => {
  test('sums K and V float32 rows over the layers that own their KV storage', () => {
    // Own layers are the first four: three sliding-width 256 rows and one full-width 512 row...
    // sliding, sliding, full, sliding => 256 + 256 + 512 + 256 = 1280 values, 2 tensors, 4 bytes.
    expect(kvBytesPerToken(textConfig)).toBe(2 * 4 * 1280);
  });

  test('reads a nested text_config and scales with the KV head count', () => {
    expect(kvBytesPerToken({ text_config: { ...textConfig, num_key_value_heads: 2 } })).toBe(
      2 * 4 * 2 * 1280,
    );
  });

  test.each([
    ['null', null],
    ['a non-object', 'text'],
    ['missing layer types', { ...textConfig, layer_types: undefined }],
    ['a fractional count', { ...textConfig, num_hidden_layers: 2.5 }],
    ['a missing head size', { ...textConfig, head_dim: undefined }],
    ['a missing shared count', { ...textConfig, num_kv_shared_layers: undefined }],
  ])('returns undefined for %s', (_name, config) => {
    expect(kvBytesPerToken(config)).toBeUndefined();
  });
});

describe('memoryPlan', () => {
  const input = { capacity: 100, freeBytes: 10000, kvPerToken: 10, weightsBytes: 500 };

  test('adds the weights to the full KV allocation and derives the target and ceiling', () => {
    expect(memoryPlan(input)).toEqual({
      ceiling: 3500,
      estimate: 1500,
      target: 2500,
      withinCeiling: true,
      withinTarget: true,
    });
    expect(MEMORY_TARGET_FRACTION).toBe(0.25);
    expect(MEMORY_CEILING_FRACTION).toBe(0.35);
  });

  test('flags an estimate above the target but under the ceiling', () => {
    expect(memoryPlan({ ...input, capacity: 250 })).toMatchObject({
      estimate: 3000,
      withinCeiling: true,
      withinTarget: false,
    });
  });

  test('flags an estimate above the ceiling', () => {
    expect(memoryPlan({ ...input, capacity: 400 })).toMatchObject({
      estimate: 4500,
      withinCeiling: false,
      withinTarget: false,
    });
  });
});

describe('checkMemory', () => {
  const depsFor = (freeBytes: number) => {
    const logs: string[] = [];
    const deps = {
      freeMemory: () => freeBytes,
      log: (message: string) => logs.push(message),
      openLocalFile: async () => ({ body: () => 'body', size: 1000 }),
      readText: async () => JSON.stringify(textConfig),
    } as unknown as ReaderDependencies;
    return { deps, logs };
  };
  test('refuses an instance above the free ceiling when it enforces', async () => {
    const { deps, logs } = depsFor(1000);
    expect(checkMemory(deps, '/snap', 8192)).rejects.toThrow(
      'One reader instance would exceed its memory ceiling',
    );
    expect(logs).toEqual([]);
  });
  test('logs the same figures and still loads when the limiter owns admission', async () => {
    const { deps, logs } = depsFor(1000);
    await checkMemory(deps, '/snap', 8192, false);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('above the target');
  });
  test('logs without a warning when the instance fits the target', async () => {
    const { deps, logs } = depsFor(10 ** 12);
    await checkMemory(deps, '/snap', 8192);
    expect(logs[0]).not.toContain('above the target');
  });
});
