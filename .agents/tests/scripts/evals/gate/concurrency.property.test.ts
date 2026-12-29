import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  hostCommandArguments,
  planConcurrency,
} from '../../../../scripts/evals/gate/concurrency.js';

const bytes = fc.integer({ max: 1_000_000_000_000, min: 0 });
const estimate = fc.integer({ max: 100_000_000_000, min: 1 });
describe('concurrency properties', () => {
  test('planned instances are non-decreasing in free memory and within the ceiling', async () => {
    await fc.assert(
      fc.property(bytes, bytes, estimate, (free, extra, cost) => {
        const smaller = planConcurrency({ freeBytes: free, instanceEstimateBytes: cost });
        const larger = planConcurrency({ freeBytes: free + extra, instanceEstimateBytes: cost });
        expect(larger.instances).toBeGreaterThanOrEqual(smaller.instances);
        expect(larger.instances).toBeLessThanOrEqual(1);
      }),
    );
  });
  test('the client batch stays within its floor and ceiling', async () => {
    await fc.assert(
      fc.property(bytes, estimate, (free, cost) => {
        const { clientBatch } = planConcurrency({ freeBytes: free, instanceEstimateBytes: cost });
        expect(clientBatch >= 2 && clientBatch <= 4).toBe(true);
      }),
    );
  });
  test('a negative free figure or a non-positive estimate is refused', async () => {
    await fc.assert(
      fc.property(fc.integer({ max: -1 }), (bad) => {
        expect(() => planConcurrency({ freeBytes: bad, instanceEstimateBytes: 1 })).toThrow();
        expect(() => planConcurrency({ freeBytes: 1, instanceEstimateBytes: bad })).toThrow();
      }),
    );
  });
  test('hostCommandArguments carries each option value after its flag', async () => {
    await fc.assert(
      fc.property(fc.nat(), fc.nat(), (instances, capacity) => {
        const args = hostCommandArguments({
          capacity,
          instances,
          socketPath: '/s',
          toolsRoot: '/t',
        });
        expect(args.slice(1)).toEqual([
          '--socket',
          '/s',
          '--instances',
          String(instances),
          '--capacity',
          String(capacity),
        ]);
      }),
    );
  });
});
