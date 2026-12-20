import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import type { CommandResult } from '../../../utils/contracts.js';

const { isIndexStale, reasonFor } = await import('../../../utils/knowledge-base/freshness.js');

const root = '/work/repo';
const ok = (stdout: string): CommandResult => ({ code: 0, stderr: '', stdout });
const dependenciesFor = (headMs: number, changedMtimeMs: number) => ({
  executor: async (spec: { readonly args: readonly string[] }): Promise<CommandResult> => {
    const responders: Readonly<Record<string, string>> = {
      diff: 'changed.ts\n',
      log: `${new Date(headMs).toISOString()}\n`,
      'ls-files': '',
      'rev-parse': 'true\n',
    };
    return ok(responders[spec.args[0] ?? ''] ?? '');
  },
  now: () => 0,
  sleep: async () => undefined,
  statMtimeMs: async () => changedMtimeMs,
});
const instant = fc.integer({ max: 1_900_000_000_000, min: 1_000_000_000_000 });
const staleAt = (indexedMs: number, headMs: number, mtimeMs: number): Promise<string> =>
  isIndexStale(root, new Date(indexedMs).toISOString(), dependenciesFor(headMs, mtimeMs));

describe('freshness properties', () => {
  test('staleness is monotonic in the index time', async () => {
    await fc.assert(
      fc.asyncProperty(
        instant,
        instant,
        instant,
        instant,
        async (first, second, headMs, mtimeMs) => {
          const [earlier, later] = first <= second ? [first, second] : [second, first];
          const laterState = await staleAt(later, headMs, mtimeMs);
          const earlierState = await staleAt(earlier, headMs, mtimeMs);
          expect(laterState === 'stale' && earlierState !== 'stale').toBe(false);
        },
      ),
    );
  });

  test('a head newer than the index is stale and an older tree is fresh', async () => {
    await fc.assert(
      fc.asyncProperty(instant, fc.integer({ max: 100_000, min: 1000 }), async (indexedMs, gap) => {
        expect(await staleAt(indexedMs, indexedMs + gap, 0)).toBe('stale');
        expect(await staleAt(indexedMs, indexedMs - gap, indexedMs - gap)).toBe('fresh');
      }),
    );
  });

  test('a missing or unreadable index time is unchecked', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(null, 'not a date'), async (indexedAt) =>
        expect(await isIndexStale(root, indexedAt, dependenciesFor(0, 0))).toBe('unchecked'),
      ),
    );
  });

  test('reasonFor names a reason for every job state and creation flag', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('failed' as const, 'succeeded' as const, 'timeout' as const),
        fc.boolean(),
        fc.boolean(),
        (state, rootNotAllowed, creating) => {
          const reason = reasonFor({ attempts: [], detail: '', rootNotAllowed, state }, creating);
          expect(reason).toBe(rootNotAllowed ? 'root-not-allowed' : reason);
          expect(typeof reason).toBe('string');
        },
      ),
    );
  });
});
