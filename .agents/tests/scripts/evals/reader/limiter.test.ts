import { describe, expect, test } from 'bun:test';
import { createLimiter } from '../../../../scripts/evals/reader/limiter.js';

/**
 * Behavior matrix for the provider-level concurrency limiter.
 *
 * The production change each case must catch: a limiter that admits more tasks than its budget, a
 * waiter that runs before the occupant releases, a zero budget that runs unlocked instead of
 * refusing, or a state report that hides the queue.
 */

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('concurrency budget', () => {
  test('serializes two waiters on a one-slot budget and runs them in order', async () => {
    const limiter = createLimiter({ limit: 1 });
    const order: string[] = [];
    await Promise.all([
      limiter.run(async () => {
        order.push('first');
        await tick();
        order.push('first-done');
      }),
      limiter.run(async () => {
        order.push('second');
      }),
    ]);
    expect(order).toEqual(['first', 'first-done', 'second']);
    expect(limiter.state()).toEqual({ active: 0, limit: 1, waiting: 0 });
  });

  test('never exceeds the budget, and reports the queue depth while tasks wait', async () => {
    const limiter = createLimiter({ limit: 2 });
    let peak = 0;
    let waitingPeak = 0;
    const watch = setInterval(() => {
      const state = limiter.state();
      peak = Math.max(peak, state.active);
      waitingPeak = Math.max(waitingPeak, state.waiting);
    }, 0);
    const run = (): Promise<void> =>
      limiter.run(async () => {
        peak = Math.max(peak, limiter.state().active);
        await tick();
      });
    await Promise.all([run(), run(), run(), run()]);
    clearInterval(watch);
    expect(peak).toBe(2);
    expect(waitingPeak).toBe(2);
    expect(limiter.state()).toEqual({ active: 0, limit: 2, waiting: 0 });
  });

  test('refuses a zero budget instead of running unlocked', async () => {
    const limiter = createLimiter({ limit: 0 });
    let ran = false;
    expect(
      limiter.run(async () => {
        ran = true;
      }),
    ).rejects.toThrow('A zero concurrency budget refuses every task');
    await tick();
    expect(ran).toBe(false);
    expect(limiter.state()).toEqual({ active: 0, limit: 0, waiting: 0 });
  });

  test('releases the slot when the task rejects, so a failure never leaks capacity', async () => {
    const limiter = createLimiter({ limit: 1 });
    expect(
      limiter.run(async () => {
        throw new Error('slot owner failed');
      }),
    ).rejects.toThrow('slot owner failed');
    const value = await limiter.run(async () => 'next');
    expect(value).toBe('next');
    expect(limiter.state().active).toBe(0);
  });

  test('rejects a budget that is not a non-negative whole number', () => {
    expect(() => createLimiter({ limit: 1.5 })).toThrow('non-negative whole number');
    expect(() => createLimiter({ limit: -1 })).toThrow('non-negative whole number');
  });
});
