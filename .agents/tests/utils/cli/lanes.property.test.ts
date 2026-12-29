import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { laneList, laneSummary } from '../../../utils/cli/lanes.js';

const lane = fc.record({
  cost: fc.constantFrom('gpu' as const, 'static' as const),
  id: fc.string(),
  summary: fc.string(),
});

describe('lanes properties', () => {
  test('the list has one line per lane', async () => {
    await fc.assert(
      fc.property(fc.array(lane), (lanes) => expect(laneList(lanes)).toHaveLength(lanes.length)),
    );
  });

  test('each summary contains the lane id, cost and summary', async () => {
    await fc.assert(
      fc.property(lane, (entry) => {
        const line = laneSummary(entry);
        expect([entry.id, entry.cost, entry.summary].every((part) => line.includes(part))).toBe(
          true,
        );
      }),
    );
  });
});
