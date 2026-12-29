import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  gib,
  kvBytesPerToken,
  MEMORY_CEILING_FRACTION,
  memoryPlan,
} from '../../../../scripts/evals/reader/memory.js';

const size = fc.integer({ max: 1_000_000_000_000, min: 0 });
const input = fc.record({
  capacity: fc.nat({ max: 200_000 }),
  freeBytes: size,
  kvPerToken: fc.nat({ max: 10_000_000 }),
  weightsBytes: size,
});
describe('memory properties', () => {
  test('memoryPlan ceiling and target are non-decreasing in free memory', async () => {
    await fc.assert(
      fc.property(input, size, (base, extra) => {
        const smaller = memoryPlan(base);
        const larger = memoryPlan({ ...base, freeBytes: base.freeBytes + extra });
        expect(larger.ceiling).toBeGreaterThanOrEqual(smaller.ceiling);
        expect(larger.target).toBeGreaterThanOrEqual(smaller.target);
      }),
    );
  });
  test('memoryPlan limits never exceed their fractions of free memory', async () => {
    await fc.assert(
      fc.property(input, (value) => {
        const plan = memoryPlan(value);
        expect(plan.ceiling).toBeLessThanOrEqual(value.freeBytes * MEMORY_CEILING_FRACTION);
        expect(plan.withinTarget && !plan.withinCeiling).toBe(false);
      }),
    );
  });
  // biome-ignore lint/security/noSecrets: -
  test('kvBytesPerToken never throws on any value', async () => {
    await fc.assert(
      fc.property(fc.anything(), (value) => {
        const bytes = kvBytesPerToken(value);
        expect(bytes === undefined || bytes >= 0).toBe(true);
      }),
    );
  });
  test('gib renders one decimal place', async () => {
    await fc.assert(fc.property(size, (bytes) => expect(gib(bytes)).toMatch(/^\d+\.\d$/u)));
  });
});
