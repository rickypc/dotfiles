import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { createLimiter } from '../../../../scripts/evals/reader/limiter.js';

const pause = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};
describe('createLimiter properties', () => {
  test('running tasks never exceed the limit and every task runs once', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ max: 4, min: 1 }),
        fc.integer({ max: 12, min: 0 }),
        async (limit, count) => {
          const limiter = createLimiter({ limit });
          let running = 0;
          let peak = 0;
          const runs = new Map<number, number>();
          await Promise.all(
            Array.from({ length: count }, (_, index) =>
              limiter.run(async () => {
                running += 1;
                peak = Math.max(peak, running);
                runs.set(index, (runs.get(index) ?? 0) + 1);
                await pause();
                running -= 1;
                return index;
              }),
            ),
          );
          expect(peak).toBeLessThanOrEqual(limit);
          expect([...runs.values()].every((times) => times === 1) && runs.size === count).toBe(
            true,
          );
        },
      ),
    );
  });
  test('a negative or fractional limit is refused', async () => {
    await fc.assert(
      fc.property(
        fc.oneof(fc.integer({ max: -1 }), fc.double({ noInteger: true, noNaN: true })),
        (limit) => expect(() => createLimiter({ limit })).toThrow(),
      ),
    );
  });
});
