import { freemem, homedir } from 'node:os';
import path from 'node:path';
import { cacheRootOf, MAX_CONTEXT_TOKENS, MODEL_ID, MODEL_REVISION } from '../reader/index.js';
import { kvBytesPerToken } from '../reader/memory.js';

// The two figures a record run samples once: this machine's free memory and one instance's cost.
export const freeMemoryOf = (): number => freemem();

// One resident instance costs its weights plus the KV cache it allocates up front, sized at the
// largest context capacity so a run never under-provisions its instances.
export const instanceEstimateBytes = async (
  snapshotDir: string,
  capacity: number = MAX_CONTEXT_TOKENS,
): Promise<number> => {
  const weights = Bun.file(path.join(snapshotDir, 'model.safetensors'));
  const configText = await Bun.file(path.join(snapshotDir, 'config.json')).text();
  const kvPerToken = kvBytesPerToken(JSON.parse(configText));
  if (kvPerToken === undefined) {
    throw new Error('The model config does not describe a KV cache this estimator can size.');
  }
  return weights.size + capacity * kvPerToken;
};

// The pinned snapshot: the estimator reads the same weights and config the reader loads.
export const snapshotDirFor = (
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string =>
  path.join(
    cacheRootOf(env, home),
    `models--${MODEL_ID.replace('/', '--')}`,
    'snapshots',
    MODEL_REVISION,
  );

export const instanceEstimateBytesOf = (): Promise<number> =>
  instanceEstimateBytes(snapshotDirFor(process.env, homedir()));
