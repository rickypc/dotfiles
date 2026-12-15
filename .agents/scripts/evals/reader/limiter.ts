/**
 * scripts/evals/reader/limiter.ts - the provider-level concurrency limiter.
 *
 * The reader budget is the probe-computed instance count with the 25 percent buffer the engine
 * applies, and it belongs to the provider: a caller hands the provider a request, never a
 * concurrency number. This limiter is the one place that budget is enforced, so two concurrent
 * callApi invocations share the model rather than two callers each opening their own slot.
 *
 * The queue is FIFO and the release is deferred to the slot's own completion, so a waiter that
 * arrives while every slot is busy runs after the occupant that took the last one. A zero budget
 * refuses instead of deadlocking, because a caller that computed zero must fix its probe.
 */

/** The limiter boundary, so a test can inject a clock and never sleep on the real one. */
export interface ConcurrencyLimiter {
  /** Runs one task inside a slot, resolving when it resolves. */
  readonly run: <T>(task: () => Promise<T>) => Promise<T>;
  /** How many tasks may run at once, and how many are waiting. */
  readonly state: () => {
    readonly active: number;
    readonly limit: number;
    readonly waiting: number;
  };
}

export interface LimiterOptions {
  /** How many tasks may run at once; zero refuses rather than running unlocked. */
  readonly limit: number;
  /** Injected for a test; the default clock never blocks, because the queue needs no timer. */
  readonly now?: () => number;
}

export const createLimiter = (options: LimiterOptions): ConcurrencyLimiter => {
  if (!Number.isSafeInteger(options.limit) || options.limit < 0) {
    throw new Error(
      `A concurrency limit must be a non-negative whole number: ${String(options.limit)}`,
    );
  }
  let active = 0;
  let waiting = 0;
  const queue: (() => void)[] = [];
  const release = (): void => {
    active -= 1;
    const next = queue.shift();
    if (next === undefined) {
      return;
    }
    active += 1;
    next();
  };
  return {
    run: async <T>(task: () => Promise<T>): Promise<T> => {
      if (options.limit === 0) {
        throw new Error(
          'A zero concurrency budget refuses every task; fix the probe before running.',
        );
      }
      if (active < options.limit && waiting === 0) {
        active += 1;
        try {
          return await task();
        } finally {
          release();
        }
      }
      waiting += 1;
      try {
        await new Promise<void>((resolve) => {
          queue.push(resolve);
        });
        try {
          return await task();
        } finally {
          release();
        }
      } finally {
        waiting -= 1;
      }
    },
    state: () => ({ active, limit: options.limit, waiting }),
  };
};
