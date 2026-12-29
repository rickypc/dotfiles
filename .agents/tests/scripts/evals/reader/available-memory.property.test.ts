import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  availableMemory,
  reclaimableBytes,
} from '../../../../scripts/evals/reader/available-memory.js';

describe('available-memory properties', () => {
  test('reclaimableBytes never throws and is non-negative when defined', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) => {
        const bytes = reclaimableBytes(text);
        expect(bytes === undefined || bytes >= 0).toBe(true);
      }),
    );
  });
  test('availableMemory is never below the free figure', async () => {
    await fc.assert(
      fc.property(
        fc.nat(),
        fc.constantFrom('darwin', 'linux'),
        fc.string(),
        (freeBytes, platform, vmStat) =>
          expect(
            availableMemory({ freeBytes: () => freeBytes, platform, vmStat: () => vmStat }),
          ).toBeGreaterThanOrEqual(freeBytes),
      ),
    );
  });
  test('availableMemory falls back to the free figure when vm_stat throws', async () => {
    await fc.assert(
      fc.property(fc.nat(), (freeBytes) =>
        expect(
          availableMemory({
            freeBytes: () => freeBytes,
            platform: 'darwin',
            vmStat: () => {
              throw new Error('no vm_stat');
            },
          }),
        ).toBe(freeBytes),
      ),
    );
  });
});
