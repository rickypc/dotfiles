/**
 * scripts/evals/reader/limiter.ts - the provider-level admission limiter.
 *
 * The limiter is the one owner of the admission rule. A task enters when a slot is free and its
 * estimated cost fits the share of the memory (75%, so a quarter stays free) that is free right now. The free
 * figure is sampled again on every arrival and every release, so a task that waited is judged on
 * the current figure, never on the one from when the run started. The slot count is only a
 * ceiling. A lone task always enters, because waiting on an empty limiter would never end; its
 * shortfall is reported instead, and capacity is never reduced to force a fit.
 *
 * The queue is FIFO. A zero ceiling refuses instead of deadlocking.
 */
export interface ConcurrencyLimiter {
  /** Runs one task inside a slot; `cost` is the bytes the task will hold while it runs. */
  readonly run: <T>(task: () => Promise<T>, cost?: number) => Promise<T>;
  readonly state: () => {
    readonly active: number;
    readonly limit: number;
    readonly waiting: number;
  };
}
export interface LimiterOptions {
  /** The share of the free bytes the running tasks may hold together. */
  readonly fraction?: number;
  /** Bytes free right now; without it only the slot ceiling applies. */
  readonly freeBytes?: () => number;
  /** How many tasks may run at once; zero refuses rather than running unlocked. */
  readonly limit: number;
  /** Called with one line when a lone task enters although its cost exceeds the share. */
  readonly onShortfall?: (message: string) => void;
}
interface Waiter {
  readonly cost: number;
  readonly resolve: () => void;
}
const DEFAULT_FRACTION = 0.75;
export const createLimiter = (options: LimiterOptions): ConcurrencyLimiter => {
  if (!Number.isSafeInteger(options.limit) || options.limit < 0) {
    throw new Error(
      `A concurrency limit must be a non-negative whole number: ${String(options.limit)}`,
    );
  }
  const fraction = options.fraction ?? DEFAULT_FRACTION;
  let active = 0;
  let activeCost = 0;
  const queue: Waiter[] = [];
  const share = (): number => (options.freeBytes?.() ?? Number.POSITIVE_INFINITY) * fraction;
  const admits = (cost: number): boolean => {
    if (active >= options.limit) {
      return false;
    }
    if (active === 0) {
      if (cost > share()) {
        options.onShortfall?.(
          `admitted a lone task of ${cost} bytes above the ${Math.floor(share())} byte share`,
        );
      }
      return true;
    }
    return activeCost + cost <= share();
  };
  const admitWaiting = (): void => {
    for (let head = queue[0]; head !== undefined && admits(head.cost); head = queue[0]) {
      queue.shift();
      active += 1;
      activeCost += head.cost;
      head.resolve();
    }
  };
  return {
    run: async <T>(task: () => Promise<T>, cost = 0): Promise<T> => {
      if (options.limit === 0) {
        throw new Error(
          'A zero concurrency budget refuses every task; fix the probe before running.',
        );
      }
      await new Promise<void>((resolve) => {
        queue.push({ cost, resolve });
        admitWaiting();
      });
      try {
        return await task();
      } finally {
        active -= 1;
        activeCost -= cost;
        admitWaiting();
      }
    },
    state: () => ({ active, limit: options.limit, waiting: queue.length }),
  };
};
