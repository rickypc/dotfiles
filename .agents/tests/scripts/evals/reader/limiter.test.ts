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
describe('memory admission', () => {
  const gate = () => {
    let open: () => void = () => {};
    const closed = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { closed, open };
  };
  test('holds a task whose cost does not fit the free share until a slot releases', async () => {
    const free = 400;
    const limiter = createLimiter({ fraction: 0.25, freeBytes: () => free, limit: 4 });
    const first = gate();
    const started: string[] = [];
    const a = limiter.run(async () => {
      started.push('a');
      await first.closed;
    }, 100);
    const b = limiter.run(async () => {
      started.push('b');
    }, 100);
    await tick();
    expect(started).toEqual(['a']);
    expect(limiter.state()).toEqual({ active: 1, limit: 4, waiting: 1 });
    first.open();
    await Promise.all([a, b]);
    expect(started).toEqual(['a', 'b']);
  });
  test('judges a waiter on the free figure sampled again at the release', async () => {
    let free = 400;
    const limiter = createLimiter({ fraction: 0.25, freeBytes: () => free, limit: 4 });
    const first = gate();
    const running = new Set<string>();
    let peak = 0;
    const task = (name: string, hold?: Promise<void>) => async () => {
      running.add(name);
      peak = Math.max(peak, running.size);
      await (hold ?? tick());
      running.delete(name);
    };
    const a = limiter.run(task('a', first.closed), 100);
    const b = limiter.run(task('b'), 100);
    const c = limiter.run(task('c'), 100);
    await tick();
    expect(limiter.state().waiting).toBe(2);
    free = 1000;
    first.open();
    await Promise.all([a, b, c]);
    expect(peak).toBe(2);
  });
  test('admits a lone task above the share and reports the shortfall', async () => {
    const messages: string[] = [];
    const limiter = createLimiter({
      freeBytes: () => 100,
      limit: 2,
      onShortfall: (message) => messages.push(message),
    });
    const result = await limiter.run(async () => 'ran', 1000);
    expect(result).toBe('ran');
    expect(messages).toEqual(['admitted a lone task of 1000 bytes above the 75 byte share']);
  });
  test('admits a lone task that exceeds the share without a shortfall reporter', async () => {
    const limiter = createLimiter({ freeBytes: () => 100, limit: 1 });
    expect(await limiter.run(async () => 'ran', 1000)).toBe('ran');
  });
  test('never holds a task back for memory when no free figure is given', async () => {
    const limiter = createLimiter({ limit: 3 });
    const first = gate();
    const started: string[] = [];
    const runs = ['a', 'b', 'c'].map((name) =>
      limiter.run(async () => {
        started.push(name);
        await first.closed;
      }, Number.MAX_SAFE_INTEGER),
    );
    await tick();
    expect(started).toEqual(['a', 'b', 'c']);
    first.open();
    await Promise.all(runs);
  });
  test('uses the configured share fraction', async () => {
    const limiter = createLimiter({ fraction: 0.5, freeBytes: () => 400, limit: 4 });
    const first = gate();
    const started: string[] = [];
    const a = limiter.run(async () => {
      started.push('a');
      await first.closed;
    }, 100);
    const b = limiter.run(async () => {
      started.push('b');
      await first.closed;
    }, 100);
    await tick();
    expect(started).toEqual(['a', 'b']);
    first.open();
    await Promise.all([a, b]);
  });
});

describe('ten-task admission', () => {
  test('keeps two tasks running while memory admits two, and admits the next the moment a slot releases', async () => {
    const free = 800;
    const limiter = createLimiter({ fraction: 0.25, freeBytes: () => free, limit: 4 });
    const timeline: string[] = [];
    const running = new Set<number>();
    const peaks: number[] = [];
    const releases: Array<() => void> = [];
    const runs = Array.from({ length: 10 }, (_, index) =>
      limiter.run(async () => {
        running.add(index);
        peaks.push(running.size);
        timeline.push(`start ${index}`);
        await new Promise<void>((resolve) => {
          releases[index] = resolve;
        });
        running.delete(index);
        timeline.push(`end ${index}`);
        return index;
      }, 100),
    );
    await tick();
    expect(timeline).toEqual(['start 0', 'start 1']);
    const afterRelease: (string | undefined)[] = [];
    for (let index = 0; index < 10; index += 1) {
      releases[index]?.();
      await tick();
      afterRelease.push(timeline.at(-1));
    }
    expect(afterRelease.slice(0, 8)).toEqual(
      [2, 3, 4, 5, 6, 7, 8, 9].map((index) => `start ${index}`),
    );
    const results = await Promise.all(runs);
    expect(results).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(Math.max(...peaks)).toBe(2);
    expect(limiter.state()).toEqual({ active: 0, limit: 4, waiting: 0 });
  });
});
describe('default admission share', () => {
  test('by default admits tasks while they hold three quarters of the free bytes', async () => {
    const limiter = createLimiter({ freeBytes: () => 1000, limit: 5 });
    const started: number[] = [];
    const releases: Array<() => void> = [];
    const runs = Array.from({ length: 5 }, (_, index) =>
      limiter.run(async () => {
        started.push(index);
        await new Promise<void>((resolve) => {
          releases[index] = resolve;
        });
      }, 300),
    );
    await tick();
    expect(started).toEqual([0, 1]);
    releases[0]?.();
    await tick();
    expect(started).toEqual([0, 1, 2]);
    for (const [index] of runs.entries()) {
      releases[index]?.();
      await tick();
      releases[index]?.();
    }
    await Promise.all(runs);
    expect(started).toEqual([0, 1, 2, 3, 4]);
  });
});
