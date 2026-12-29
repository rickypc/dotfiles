import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { snapshotDirFor } from '../../../../scripts/evals/gate/probe.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
describe('snapshotDirFor properties', () => {
  test('is deterministic and under the cache root of the environment', async () => {
    await fc.assert(
      fc.property(word, word, (home, hf) => {
        const dir = snapshotDirFor({ HF_HOME: `/${hf}` }, home);
        expect(snapshotDirFor({ HF_HOME: `/${hf}` }, home)).toBe(dir);
        expect(dir.startsWith(`/${hf}/hub/`)).toBe(true);
      }),
    );
  });
});
