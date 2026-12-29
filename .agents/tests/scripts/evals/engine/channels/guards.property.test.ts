import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  backtickedSpansOf,
  bannedFillerIn,
  COMPRESS_GUARDS,
  DESLOP_GUARDS,
  guardIdsFor,
  judgmentWordsIn,
  MATRIX_GUARDS,
  runChannelGuards,
} from '../../../../../scripts/evals/engine/channels/guards.js';

describe('channel guards properties', () => {
  test.each([
    { name: 'backtickedSpansOf', run: backtickedSpansOf },
    { name: 'bannedFillerIn', run: bannedFillerIn },
    { name: 'judgmentWordsIn', run: judgmentWordsIn },
  ])('$name never throws on any string', async ({ run }) => {
    await fc.assert(
      fc.property(fc.string(), (text) => expect(Array.isArray(run(text))).toBe(true)),
    );
  });
  test('every detected span lies within the text', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) =>
        expect(backtickedSpansOf(text).every((span) => text.includes(span))).toBe(true),
      ),
    );
  });
  test('guardIdsFor is total over any channel name', async () => {
    await fc.assert(
      fc.property(fc.string(), (channel) =>
        expect([COMPRESS_GUARDS, DESLOP_GUARDS, MATRIX_GUARDS]).toContain(guardIdsFor(channel)),
      ),
    );
  });
  test('runChannelGuards with an empty registry leaves every guard undecided', async () => {
    await fc.assert(
      fc.property(fc.constantFrom('compress', 'deslop', 'matrix'), fc.string(), (channel, text) => {
        const run = runChannelGuards(channel, text, { protectedSpans: [] } as never, {});
        expect(run.undecided.map(({ id }) => id)).toEqual([...guardIdsFor(channel)]);
      }),
    );
  });
});
