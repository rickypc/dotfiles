import { describe, expect, mock, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import * as realOs from 'node:os';
import { MODEL_REVISION } from '../../../../scripts/evals/reader/index.js';
import { kvBytesPerToken } from '../../../../scripts/evals/reader/memory.js';

// A frozen free-memory figure keeps the sampled probe deterministic across machines.
mock.module('node:os', () => ({ ...realOs, freemem: mock(() => 8 * 1024 ** 3) }));

const { freeMemoryOf, instanceEstimateBytes, instanceEstimateBytesOf, snapshotDirFor } =
  await import('../../../../scripts/evals/gate/probe.js');

// Four layers; the first two own their KV rows: 256 + 512 values, K and V, four bytes each.
const MODEL_CONFIG = JSON.stringify({
  global_head_dim: 512,
  head_dim: 256,
  layer_types: ['sliding_attention', 'full_attention', 'sliding_attention', 'full_attention'],
  num_hidden_layers: 4,
  num_key_value_heads: 1,
  num_kv_shared_layers: 2,
});

const KV_PER_TOKEN = kvBytesPerToken(JSON.parse(MODEL_CONFIG)) as number;

let tempCount = 0;

// A scratch snapshot directory; deletion is prohibited, so the janitor collects it.
const tempWork = (): string => {
  tempCount += 1;
  const work = `${Bun.env.TMPDIR ?? '/tmp'}/probe-snapshot-${Date.now()}-${tempCount}`;
  mkdirSync(work, { recursive: true });
  return work;
};

const writeSnapshot = async (
  work: string,
  weightsBytes: number,
  config = MODEL_CONFIG,
): Promise<string> => {
  await Bun.write(`${work}/model.safetensors`, new Uint8Array(weightsBytes));
  await Bun.write(`${work}/config.json`, config);
  return work;
};

describe('snapshotDirFor', () => {
  test('builds the pinned snapshot path under the hugging face hub', () => {
    expect(snapshotDirFor({ HF_HOME: '/cache' }, '/home/reader')).toBe(
      `/cache/hub/models--google--gemma-4-E2B-it-qat-mobile-transformers/snapshots/${MODEL_REVISION}`,
    );
  });

  test('falls back to the home cache when no HF_HOME is set', () => {
    expect(snapshotDirFor({}, '/home/reader')).toBe(
      `/home/reader/.cache/huggingface/hub/models--google--gemma-4-E2B-it-qat-mobile-transformers/snapshots/${MODEL_REVISION}`,
    );
  });
});

describe('instanceEstimateBytes', () => {
  test('adds the weights to the KV cache at the given capacity', async () => {
    const work = await writeSnapshot(tempWork(), 1024);

    expect(await instanceEstimateBytes(work, 8192)).toBe(1024 + 8192 * KV_PER_TOKEN);
  });

  test('sizes the estimate at the largest capacity by default', async () => {
    const work = await writeSnapshot(tempWork(), 1024);
    const { MAX_CONTEXT_TOKENS } = await import('../../../../scripts/evals/reader/index.js');

    expect(await instanceEstimateBytes(work)).toBe(1024 + MAX_CONTEXT_TOKENS * KV_PER_TOKEN);
  });

  test('rejects a config the estimator cannot size', async () => {
    const work = await writeSnapshot(tempWork(), 1024, '{"a":1}');

    expect(instanceEstimateBytes(work, 8192)).rejects.toThrow('KV cache');
  });
});

describe('the sampled figures', () => {
  test('freeMemoryOf reports this machine free bytes', () => {
    expect(freeMemoryOf()).toBe(8 * 1024 ** 3);
  });

  test('instanceEstimateBytesOf sizes the pinned snapshot in the configured cache', async () => {
    const home = tempWork();
    const work = `${home}/hub/models--google--gemma-4-E2B-it-qat-mobile-transformers/snapshots/${MODEL_REVISION}`;
    mkdirSync(work, { recursive: true });
    await writeSnapshot(work, 1024);
    const previous = process.env.HF_HOME;
    process.env.HF_HOME = home;

    try {
      expect(await instanceEstimateBytesOf()).toBe(1024 + 131072 * KV_PER_TOKEN);
    } finally {
      if (previous === undefined) {
        delete process.env.HF_HOME;
      } else {
        process.env.HF_HOME = previous;
      }
    }
  });
});
